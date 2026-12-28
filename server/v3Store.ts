import crypto from 'node:crypto';
import type express from 'express';
import { z } from 'zod';
import { getEmailProviderHealth, resolveEmailConfig } from '../src/lib/email.ts';
import {
  buildReputationBreakdown,
  COMMUNITY_TOPIC_CHANNELS,
  computeLearningPlanProgress,
} from '../src/lib/v3CommunityMentorship.ts';
import {
  canManageOrganization,
  canTransitionOpportunityStatus,
  explainTalentMatch,
  type ApplicationStatus,
  type CompensationType,
  type OpportunityStatus,
  type OrganizationRole,
  type OrganizationType,
} from '../src/lib/v3OrgsOpportunities.ts';
import {
  AI_CAPABILITY_REGISTRY,
  AI_SAFEGUARDS,
  ALLOWED_API_KEY_SCOPES,
  generateScopedApiKey,
  simulateAutomationDryRun,
} from '../src/lib/v3AiAutomation.ts';
import { SECURITY_HEADER_ASSESSMENT } from '../src/lib/v3AdminPlatform.ts';
import { isSafeHttpUrl } from '../src/lib/validation.ts';
import type { PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';
import type { Phase26Handle } from './phase26Store.ts';
import { resolveAiConfig, runGeminiCapability } from './aiAdapter.ts';

export interface V3Handle {
  recordPostRevision: (postId: string, title: string, content: string, editor: string) => void;
}

interface MentorProfileRecord {
  userId: string;
  username: string;
  displayName: string;
  roleMode: 'mentor' | 'learner' | 'both';
  declaredExpertise: string[];
  learningGoals: string;
  availabilityStatus: 'open' | 'limited' | 'paused';
  preferredCadence: string;
  maxMentees: number;
  allowContactRequests: boolean;
  updatedAt: string;
}

interface MentorshipRequestRecord {
  id: string;
  mentorId: string;
  mentorUsername: string;
  learnerId: string;
  learnerUsername: string;
  topic: string;
  goalsSummary: string;
  status: 'pending' | 'accepted' | 'declined' | 'completed' | 'withdrawn';
  createdAt: string;
  respondedAt: string | null;
}

interface LearningPlanRecord {
  id: string;
  userId: string;
  title: string;
  focusArea: string;
  milestones: Array<{ id: string; title: string; completed: boolean }>;
  progressPercent: number;
  updatedAt: string;
}

interface LearningResourceRecord {
  id: string;
  title: string;
  topic: string;
  resourceType: 'tutorial' | 'article' | 'video' | 'docs' | 'project_path';
  url: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  summary: string;
  submittedBy: string;
  createdAt: string;
}

interface OrgRecord {
  id: string;
  slug: string;
  name: string;
  orgType: OrganizationType;
  description: string;
  websiteUrl: string | null;
  visibility: 'public' | 'private';
  onboardingGuide: string;
  createdAt: string;
}

interface OrgMemberRecord {
  organizationId: string;
  userId: string;
  username: string;
  displayName: string;
  role: OrganizationRole;
  joinedAt: string;
}

interface OrgTeamRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  createdAt: string;
}

interface OrgAnnouncementRecord {
  id: string;
  organizationId: string;
  authorUsername: string;
  title: string;
  body: string;
  visibility: 'public' | 'members';
  createdAt: string;
}

interface OpportunityRecord {
  id: string;
  organizationId: string | null;
  projectSlug: string | null;
  createdByUserId: string;
  title: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary: string;
  description: string;
  requiredSkills: string[];
  eligibility: string;
  availabilityExpectation: string;
  deadlineDate: string | null;
  status: OpportunityStatus;
  createdAt: string;
}

interface ApplicationRecord {
  id: string;
  opportunityId: string;
  applicantUserId: string;
  applicantUsername: string;
  applicantDisplayName: string;
  coverNote: string;
  evidenceSummary: string;
  status: ApplicationStatus;
  shortlisted: boolean;
  reviewerFeedback: string;
  createdAt: string;
  updatedAt: string;
}

interface TalentPreferenceRecord {
  userId: string;
  discoverable: boolean;
  desiredRoles: string[];
  compensationPreferences: string[];
  showVerifiedOnly: boolean;
  updatedAt: string;
}

interface AutomationRecord {
  id: string;
  projectId: string;
  name: string;
  triggerEvent: string;
  actionType: string;
  isEnabled: boolean;
  requireConfirmation: boolean;
  createdAt: string;
}

interface AutomationExecRecord {
  id: string;
  automationId: string;
  mode: 'dry_run' | 'live';
  status: string;
  summary: string;
  executedAt: string;
}

interface ApiKeyRecord {
  id: string;
  userId: string;
  label: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  revokedAt: string | null;
  createdAt: string;
}

interface PlatformNoticeRecord {
  id: string;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'maintenance';
  isActive: boolean;
  createdAt: string;
}

interface RestrictionRecord {
  id: string;
  userId: string;
  reason: string;
  restrictionType: 'posting_paused' | 'suspended';
  restrictedByUsername: string;
  restoredAt: string | null;
  createdAt: string;
}

function slugifyOrg(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || `org-${Date.now()}`;
}

export function registerV3Routes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => PublicUser | null,
  hooks?: { logAudit?: Phase26Handle['logAudit'] }
): V3Handle {
  const audit = (
    actor: PublicUser | null,
    projectId: string | null,
    action: string,
    targetType: string,
    targetId: string
  ) => {
    hooks?.logAudit?.(actor, projectId, action, targetType, targetId);
  };
  // Workstream 1 state
  const postBookmarks = new Map<string, Set<string>>(); // userId -> Set<postId>
  const topicSubs = new Map<string, Set<string>>(); // userId -> Set<topicSlug>
  const acceptedAnswers = new Map<string, { commentId: string; acceptedBy: string; acceptedAt: string }>();
  const postRevisions = new Map<string, Array<{ version: number; title: string; content: string; editor: string; createdAt: string }>>();

  // Workstream 2 state
  const mentorProfiles = new Map<string, MentorProfileRecord>();
  const mentorshipRequests: MentorshipRequestRecord[] = [];
  const learningPlans: LearningPlanRecord[] = [];
  const learningResources: LearningResourceRecord[] = [
    {
      id: 'res-1',
      title: 'Cloudflare Workers & D1 Architecture Primer',
      topic: 'web-platform',
      resourceType: 'docs',
      url: 'https://developers.cloudflare.com/d1/',
      difficulty: 'beginner',
      summary: 'Relational SQL patterns, migrations, and parameterized queries on edge Workers.',
      submittedBy: 'elena-vance',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'res-2',
      title: 'Scoping Beginner-Friendly Open Source Issues',
      topic: 'devtools',
      resourceType: 'article',
      url: 'https://opensource.guide/how-to-contribute/',
      difficulty: 'beginner',
      summary: 'Practical checklists for turning ideas into clear contributor tasks.',
      submittedBy: 'elena-vance',
      createdAt: new Date().toISOString(),
    },
  ];

  // Workstream 3 state (empty until real orgs are created, plus sample seed if none)
  const organizations: OrgRecord[] = [];
  const orgMembers: OrgMemberRecord[] = [];
  const orgTeams: OrgTeamRecord[] = [];
  const orgAnnouncements: OrgAnnouncementRecord[] = [];
  const orgProjects = new Map<string, string>(); // projectSlug -> orgId

  // Workstream 4 state
  const opportunities: OpportunityRecord[] = [];
  const applications: ApplicationRecord[] = [];
  const talentPrefs = new Map<string, TalentPreferenceRecord>();

  // Workstream 6 state
  const automations: AutomationRecord[] = [];
  const automationExecs: AutomationExecRecord[] = [];
  const apiKeys: ApiKeyRecord[] = [];

  // Workstream 7 state
  const notices: PlatformNoticeRecord[] = [];
  const restrictions: RestrictionRecord[] = [];

  const isAdminOrMod = (user: PublicUser) => user.platformRole === 'admin' || user.platformRole === 'moderator';

  const getOrgRole = (orgId: string, userId: string): OrganizationRole | null =>
    orgMembers.find((m) => m.organizationId === orgId && m.userId === userId)?.role ?? null;

  const resolveOptionalUser = (req: express.Request): PublicUser | null => {
    const bearer = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (bearer) return store.resolveSession(bearer);
    const cookieHeader = req.header('cookie') ?? '';
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === 'draftwork_session') {
        const val = part.slice(idx + 1).trim();
        if (!val) return null;
        try {
          return store.resolveSession(decodeURIComponent(val));
        } catch {
          return null;
        }
      }
    }
    return null;
  };

  // --- WORKSTREAM 1: Community 2.0 ---
  app.get('/api/community/topics', (_req, res) => {
    res.json({ topics: COMMUNITY_TOPIC_CHANNELS });
  });

  app.get('/api/community/topics/subscriptions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ topics: Array.from(topicSubs.get(user.id) ?? []) });
  });

  app.post('/api/community/topics/subscriptions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const slug = String(req.body?.topicSlug ?? '').trim().toLowerCase();
    if (!COMMUNITY_TOPIC_CHANNELS.some((c) => c.slug === slug)) {
      res.status(400).json({ error: 'Unknown topic channel.' });
      return;
    }
    const set = topicSubs.get(user.id) ?? new Set<string>();
    let subscribed = false;
    if (set.has(slug)) set.delete(slug);
    else {
      set.add(slug);
      subscribed = true;
    }
    topicSubs.set(user.id, set);
    res.json({ topicSlug: slug, subscribed, topics: Array.from(set) });
  });

  app.get('/api/community/bookmarks', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ postIds: Array.from(postBookmarks.get(user.id) ?? []) });
  });

  app.post('/api/community/:postId/bookmark', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = store.findCommunityPostMeta(req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Community post not found.' });
      return;
    }
    const set = postBookmarks.get(user.id) ?? new Set<string>();
    let bookmarked = false;
    if (set.has(post.id)) set.delete(post.id);
    else {
      set.add(post.id);
      bookmarked = true;
    }
    postBookmarks.set(user.id, set);
    res.json({ bookmarked, postId: post.id });
  });

  app.get('/api/community/accepted-answers', (_req, res) => {
    const map: Record<string, { commentId: string; acceptedBy: string; acceptedAt: string }> = {};
    for (const [postId, val] of acceptedAnswers.entries()) map[postId] = val;
    res.json({ acceptedAnswers: map });
  });

  app.post('/api/community/:postId/accept-answer', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = store.findCommunityPost(req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Community post not found.' });
      return;
    }
    if (post.userId !== user.id && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only the question author or a moderator can mark an accepted answer.' });
      return;
    }
    const commentId = String(req.body?.commentId ?? '').trim();
    if (!commentId) {
      res.status(400).json({ error: 'Provide a valid commentId.' });
      return;
    }
    if (!post.comments.some((c) => c.id === commentId)) {
      res.status(400).json({ error: 'The selected reply does not belong to this post.' });
      return;
    }
    const entry = { commentId, acceptedBy: user.username, acceptedAt: new Date().toISOString() };
    acceptedAnswers.set(post.id, entry);
    audit(user, post.projectId, 'community.answer_accepted', 'community_post', post.id);
    res.json({ postId: post.id, accepted: entry });
  });

  app.get('/api/community/:postId/revisions', (req, res) => {
    const post = store.findCommunityPostMeta(req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Community post not found.' });
      return;
    }
    res.json({ revisions: postRevisions.get(post.id) ?? [] });
  });

  app.get('/api/community/:postId/related', (req, res) => {
    const post = store.findCommunityPost(req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Community post not found.' });
      return;
    }
    const words = new Set(
      post.title
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4)
    );
    const all = store.listCommunityPosts(null);
    const related = all
      .filter((candidate) => candidate.id !== post.id)
      .map((candidate) => {
        let score = 0;
        if (candidate.category === post.category) score += 2;
        if (post.projectId && candidate.projectId === post.projectId) score += 3;
        const candWords = candidate.title.toLowerCase().split(/[^a-z0-9]+/);
        for (const w of candWords) {
          if (words.has(w)) score += 1;
        }
        return { candidate, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((entry) => entry.candidate);
    res.json({ related });
  });

  app.get('/api/community/reputation/:username', (req, res) => {
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    const counts = store.getUserContributionCounts(target.id);
    const acceptedCount = Array.from(acceptedAnswers.values()).filter((a) => a.acceptedBy === target.username).length;
    res.json({
      username: target.username,
      reputation: buildReputationBreakdown({
        maintainerApprovedContributions: counts.maintainerApproved,
        acceptedAnswers: acceptedCount,
        publishedPosts: counts.publishedPosts,
        selfReportedContributions: counts.selfReported,
      }),
    });
  });

  // --- WORKSTREAM 2: Mentorship & Learning ---
  app.get('/api/mentorship/mentors', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const availability = typeof req.query.availability === 'string' ? req.query.availability : 'all';
    const items = Array.from(mentorProfiles.values())
      .filter((m) => m.roleMode === 'mentor' || m.roleMode === 'both')
      .filter((m) => availability === 'all' || m.availabilityStatus === availability)
      .filter((m) => !q || `${m.displayName} ${m.username} ${m.declaredExpertise.join(' ')}`.toLowerCase().includes(q));
    res.json({
      mentors: items,
      note: 'Expertise tags are self-declared unless backed by verified project contributions.',
    });
  });

  app.get('/api/mentorship/profile', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ profile: mentorProfiles.get(user.id) ?? null });
  });

  app.put('/api/mentorship/profile', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      roleMode: z.enum(['mentor', 'learner', 'both']),
      declaredExpertise: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
      learningGoals: z.string().trim().max(600).default(''),
      availabilityStatus: z.enum(['open', 'limited', 'paused']).default('open'),
      preferredCadence: z.string().trim().max(40).default('biweekly'),
      maxMentees: z.number().int().min(0).max(20).default(2),
      allowContactRequests: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid mentorship profile.' });
      return;
    }
    const record: MentorProfileRecord = {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      ...parsed.data,
      updatedAt: new Date().toISOString(),
    };
    mentorProfiles.set(user.id, record);
    res.json({ profile: record });
  });

  app.get('/api/mentorship/requests', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      requests: mentorshipRequests.filter((r) => r.mentorId === user.id || r.learnerId === user.id),
    });
  });

  app.post('/api/mentorship/requests', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mentorId = String(req.body?.mentorId ?? '').trim();
    const topic = String(req.body?.topic ?? '').trim();
    const goalsSummary = String(req.body?.goalsSummary ?? '').trim().slice(0, 600);
    if (!mentorId || mentorId === user.id || topic.length < 3) {
      res.status(400).json({ error: 'Select another mentor and provide a topic (min 3 characters).' });
      return;
    }
    const mentor = store.findUserById(mentorId);
    if (!mentor) {
      res.status(404).json({ error: 'Mentor not found.' });
      return;
    }
    const mentorProfile = mentorProfiles.get(mentorId);
    if (mentorProfile && !mentorProfile.allowContactRequests) {
      res.status(403).json({ error: 'This mentor has paused incoming requests.' });
      return;
    }
    const record: MentorshipRequestRecord = {
      id: `mreq-${crypto.randomUUID()}`,
      mentorId: mentor.id,
      mentorUsername: mentor.username,
      learnerId: user.id,
      learnerUsername: user.username,
      topic,
      goalsSummary,
      status: 'pending',
      createdAt: new Date().toISOString(),
      respondedAt: null,
    };
    mentorshipRequests.unshift(record);
    store.pushNotification(mentor.id, 'system', `${user.displayName} requested mentorship on "${topic}".`, '/mentorship');
    res.status(201).json({ request: record });
  });

  app.post('/api/mentorship/requests/:id/respond', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const record = mentorshipRequests.find((r) => r.id === req.params.id);
    if (!record || record.mentorId !== user.id) {
      res.status(404).json({ error: 'Mentorship request not found.' });
      return;
    }
    const status = req.body?.status;
    if (status !== 'accepted' && status !== 'declined') {
      res.status(400).json({ error: 'Choose accepted or declined.' });
      return;
    }
    record.status = status;
    record.respondedAt = new Date().toISOString();
    res.json({ request: record });
  });

  app.get('/api/mentorship/plans', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ plans: learningPlans.filter((p) => p.userId === user.id) });
  });

  app.post('/api/mentorship/plans', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const title = String(req.body?.title ?? '').trim();
    const focusArea = String(req.body?.focusArea ?? '').trim();
    const rawMilestones: string[] = Array.isArray(req.body?.milestones)
      ? req.body.milestones.map((m: unknown) => String(m ?? '').trim()).filter(Boolean).slice(0, 10)
      : [];
    if (title.length < 3 || !focusArea) {
      res.status(400).json({ error: 'Provide a learning plan title and focus area.' });
      return;
    }
    const milestones = rawMilestones.map((m) => ({ id: `lm-${crypto.randomUUID()}`, title: m, completed: false }));
    const plan: LearningPlanRecord = {
      id: `lp-${crypto.randomUUID()}`,
      userId: user.id,
      title,
      focusArea,
      milestones,
      progressPercent: computeLearningPlanProgress(milestones),
      updatedAt: new Date().toISOString(),
    };
    learningPlans.unshift(plan);
    res.status(201).json({ plan });
  });

  app.post('/api/mentorship/plans/:planId/milestones/:msId/toggle', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const plan = learningPlans.find((p) => p.id === req.params.planId && p.userId === user.id);
    if (!plan) {
      res.status(404).json({ error: 'Learning plan not found.' });
      return;
    }
    const ms = plan.milestones.find((m) => m.id === req.params.msId);
    if (!ms) {
      res.status(404).json({ error: 'Milestone not found.' });
      return;
    }
    ms.completed = !ms.completed;
    plan.progressPercent = computeLearningPlanProgress(plan.milestones);
    plan.updatedAt = new Date().toISOString();
    res.json({ plan });
  });

  app.get('/api/mentorship/resources', (_req, res) => {
    res.json({ resources: learningResources });
  });

  app.post('/api/mentorship/resources', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const url = String(req.body?.url ?? '').trim();
    const title = String(req.body?.title ?? '').trim();
    const topic = String(req.body?.topic ?? 'general').trim();
    if (title.length < 3 || !isSafeHttpUrl(url)) {
      res.status(400).json({ error: 'Provide a title and valid http/https URL.' });
      return;
    }
    const record: LearningResourceRecord = {
      id: `res-${crypto.randomUUID()}`,
      title,
      topic,
      resourceType: ['tutorial', 'article', 'video', 'docs', 'project_path'].includes(req.body?.resourceType)
        ? req.body.resourceType
        : 'article',
      url,
      difficulty: ['beginner', 'intermediate', 'advanced'].includes(req.body?.difficulty)
        ? req.body.difficulty
        : 'beginner',
      summary: String(req.body?.summary ?? '').trim().slice(0, 400),
      submittedBy: user.username,
      createdAt: new Date().toISOString(),
    };
    learningResources.unshift(record);
    res.status(201).json({ resource: record });
  });

  // --- WORKSTREAM 3: Organizations ---
  app.get('/api/organizations', (req, res) => {
    const user = resolveOptionalUser(req);
    const visible = organizations.filter(
      (org) => org.visibility === 'public' || (user && Boolean(getOrgRole(org.id, user.id)))
    );
    res.json({
      organizations: visible.map((org) => ({
        ...org,
        memberCount: orgMembers.filter((m) => m.organizationId === org.id).length,
        teamCount: orgTeams.filter((t) => t.organizationId === org.id).length,
      })),
    });
  });

  app.post('/api/organizations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      name: z.string().trim().min(2).max(80),
      orgType: z.enum(['research_group', 'student_org', 'open_source', 'startup', 'engineering_team']).default('open_source'),
      description: z.string().trim().max(800).default(''),
      visibility: z.enum(['public', 'private']).default('public'),
      onboardingGuide: z.string().trim().max(1500).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid organization data.' });
      return;
    }
    const baseSlug = slugifyOrg(parsed.data.name);
    const slug = organizations.some((o) => o.slug === baseSlug) ? `${baseSlug}-${Math.random().toString(36).slice(2, 5)}` : baseSlug;
    const org: OrgRecord = {
      id: `org-${crypto.randomUUID()}`,
      slug,
      name: parsed.data.name,
      orgType: parsed.data.orgType,
      description: parsed.data.description,
      websiteUrl: null,
      visibility: parsed.data.visibility,
      onboardingGuide: parsed.data.onboardingGuide,
      createdAt: new Date().toISOString(),
    };
    organizations.unshift(org);
    orgMembers.push({
      organizationId: org.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      role: 'owner',
      joinedAt: new Date().toISOString(),
    });
    audit(user, null, 'organization.created', 'organization', org.id);
    res.status(201).json({ organization: org });
  });

  app.get('/api/organizations/:slug', (req, res) => {
    const org = organizations.find((o) => o.slug === req.params.slug);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    const user = resolveOptionalUser(req);
    const viewerRole = user ? getOrgRole(org.id, user.id) : null;
    if (org.visibility === 'private' && !viewerRole && !(user && isAdminOrMod(user))) {
      res.status(403).json({ error: 'This organization is private.' });
      return;
    }
    const linkedSlugs = Array.from(orgProjects.entries())
      .filter(([, id]) => id === org.id)
      .map(([slug]) => slug);
    const enrichedProjects = linkedSlugs
      .map((slug) => {
        const meta = store.getProjectMetaBySlug(slug);
        if (!meta) return null;
        return {
          slug: meta.project.slug,
          name: meta.project.name,
          shortDescription: meta.project.shortDescription,
          maturity: meta.project.maturityLevel,
          openTasksCount: meta.tasks.filter((t) => t.status !== 'completed').length,
          contributorsCount: meta.members.filter((m) => m.membershipStatus === 'active').length,
          archivedAt: meta.project.archivedAt,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const members = viewerRole || org.visibility === 'public'
      ? orgMembers.filter((m) => m.organizationId === org.id)
      : [];
    const teams = orgTeams.filter((t) => t.organizationId === org.id);
    const publishedOpportunities = opportunities.filter(
      (o) => o.organizationId === org.id && o.status === 'published'
    ).length;

    res.json({
      organization: org,
      viewerRole,
      members,
      teams,
      announcements: orgAnnouncements.filter(
        (a) => a.organizationId === org.id && (a.visibility === 'public' || Boolean(viewerRole))
      ),
      projectSlugs: linkedSlugs,
      projects: enrichedProjects,
      analytics: {
        memberCount: orgMembers.filter((m) => m.organizationId === org.id).length,
        teamCount: teams.length,
        projectCount: enrichedProjects.length,
        openTasks: enrichedProjects.reduce((sum, p) => sum + p.openTasksCount, 0),
        publishedOpportunities,
      },
    });
  });

  app.post('/api/organizations/:slug/members', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const org = organizations.find((o) => o.slug === req.params.slug);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    if (!canManageOrganization(getOrgRole(org.id, user.id))) {
      res.status(403).json({ error: 'Only organization owners or admins can add members.' });
      return;
    }
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const role: OrganizationRole = ['admin', 'manager', 'member', 'observer'].includes(req.body?.role)
      ? req.body.role
      : 'member';
    const target = store.findUserByUsername(username);
    if (!target || target.deactivatedAt) {
      res.status(404).json({ error: 'Developer username not found.' });
      return;
    }
    const existing = orgMembers.find((m) => m.organizationId === org.id && m.userId === target.id);
    if (existing) {
      existing.role = existing.role === 'owner' ? 'owner' : role;
      audit(user, null, 'organization.member_role_updated', 'organization', org.id);
      res.json({ member: existing });
      return;
    }
    const record: OrgMemberRecord = {
      organizationId: org.id,
      userId: target.id,
      username: target.username,
      displayName: target.displayName,
      role,
      joinedAt: new Date().toISOString(),
    };
    orgMembers.push(record);
    store.pushNotification(target.id, 'system', `You were added to ${org.name} as ${role}.`, `/organizations`);
    audit(user, null, 'organization.member_added', 'organization', org.id);
    res.status(201).json({ member: record });
  });

  app.post('/api/organizations/:slug/projects', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const org = organizations.find((o) => o.slug === req.params.slug);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    if (!canManageOrganization(getOrgRole(org.id, user.id))) {
      res.status(403).json({ error: 'Only organization owners or admins can link projects.' });
      return;
    }
    const projectSlug = String(req.body?.projectSlug ?? '').trim().toLowerCase();
    const meta = store.getProjectMetaBySlug(projectSlug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const projRole = store.getUserRoleInProject(meta.project.id, user.id);
    if (projRole !== 'owner' && projRole !== 'maintainer' && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'You must be an owner or maintainer of the project to link it.' });
      return;
    }
    const existingOrgId = orgProjects.get(meta.project.slug);
    if (existingOrgId && existingOrgId !== org.id) {
      res.status(409).json({ error: 'This project is already linked to another organization.' });
      return;
    }
    orgProjects.set(meta.project.slug, org.id);
    audit(user, meta.project.id, 'organization.project_linked', 'organization', org.id);
    res.status(201).json({
      projectSlug: meta.project.slug,
      organizationId: org.id,
      project: {
        slug: meta.project.slug,
        name: meta.project.name,
        shortDescription: meta.project.shortDescription,
        maturity: meta.project.maturityLevel,
        openTasksCount: meta.tasks.filter((t) => t.status !== 'completed').length,
        contributorsCount: meta.members.filter((m) => m.membershipStatus === 'active').length,
        archivedAt: meta.project.archivedAt,
      },
    });
  });

  app.post('/api/organizations/:slug/teams', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const org = organizations.find((o) => o.slug === req.params.slug);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    if (!canManageOrganization(getOrgRole(org.id, user.id))) {
      res.status(403).json({ error: 'Only organization owners or admins can create teams.' });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Team name must be at least 2 characters.' });
      return;
    }
    const team: OrgTeamRecord = {
      id: `team-${crypto.randomUUID()}`,
      organizationId: org.id,
      name,
      description: String(req.body?.description ?? '').trim().slice(0, 400),
      createdAt: new Date().toISOString(),
    };
    orgTeams.push(team);
    res.status(201).json({ team });
  });

  app.post('/api/organizations/:slug/announcements', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const org = organizations.find((o) => o.slug === req.params.slug);
    if (!org) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    if (!canManageOrganization(getOrgRole(org.id, user.id))) {
      res.status(403).json({ error: 'Only organization owners or admins can post announcements.' });
      return;
    }
    const title = String(req.body?.title ?? '').trim();
    const body = String(req.body?.body ?? '').trim();
    if (title.length < 3 || body.length < 5) {
      res.status(400).json({ error: 'Provide an announcement title and message.' });
      return;
    }
    const record: OrgAnnouncementRecord = {
      id: `oann-${crypto.randomUUID()}`,
      organizationId: org.id,
      authorUsername: user.username,
      title,
      body,
      visibility: req.body?.visibility === 'public' ? 'public' : 'members',
      createdAt: new Date().toISOString(),
    };
    orgAnnouncements.unshift(record);
    res.status(201).json({ announcement: record });
  });

  // --- WORKSTREAM 4: Opportunities & Consent-Based Talent Discovery ---
  app.get('/api/opportunities', (req, res) => {
    const comp = typeof req.query.compensation === 'string' ? req.query.compensation : 'all';
    const projectSlug = typeof req.query.projectSlug === 'string' ? req.query.projectSlug.trim().toLowerCase() : '';
    const visible = opportunities
      .filter((o) => o.status === 'published')
      .filter((o) => comp === 'all' || o.compensationType === comp)
      .filter((o) => !projectSlug || (o.projectSlug ?? '').toLowerCase() === projectSlug);
    res.json({ opportunities: visible });
  });

  app.get('/api/opportunities/mine', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const owned = opportunities
      .filter(
        (o) =>
          o.createdByUserId === user.id ||
          (o.organizationId && canManageOrganization(getOrgRole(o.organizationId, user.id)))
      )
      .map((o) => {
        const oppApps = applications.filter((a) => a.opportunityId === o.id);
        return {
          ...o,
          applicantCount: oppApps.length,
          applications: oppApps,
        };
      });
    res.json({ opportunities: owned });
  });

  app.get('/api/opportunities/applications/mine', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mine = applications
      .filter((a) => a.applicantUserId === user.id)
      .map((a) => {
        const opp = opportunities.find((o) => o.id === a.opportunityId);
        return {
          ...a,
          opportunityTitle: opp?.title ?? 'Removed opportunity',
          roleTitle: opp?.roleTitle ?? '',
          compensationType: opp?.compensationType ?? 'unpaid_open_source',
          compensationSummary: opp?.compensationSummary ?? '',
          projectSlug: opp?.projectSlug ?? null,
          opportunityStatus: opp?.status ?? 'closed',
        };
      });
    res.json({ applications: mine });
  });

  app.delete('/api/opportunities/:id/applications/:appId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const idx = applications.findIndex(
      (a) => a.id === req.params.appId && a.opportunityId === req.params.id
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const appRecord = applications[idx];
    if (appRecord.applicantUserId !== user.id) {
      res.status(403).json({ error: 'Only the applicant can withdraw their application.' });
      return;
    }
    if (appRecord.status === 'accepted' || appRecord.status === 'declined') {
      res.status(409).json({ error: `Cannot withdraw an application that has already been ${appRecord.status}.` });
      return;
    }
    applications.splice(idx, 1);
    audit(user, null, 'opportunity.application_withdrawn', 'application', appRecord.id);
    res.json({ withdrawn: true, id: appRecord.id });
  });

  app.post('/api/opportunities', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const schema = z.object({
      title: z.string().trim().min(3).max(120),
      roleTitle: z.string().trim().min(2).max(80),
      compensationType: z.enum(['paid', 'stipend', 'equity', 'unpaid_open_source', 'academic_credit']),
      compensationSummary: z.string().trim().max(160).default(''),
      description: z.string().trim().min(15).max(3000),
      requiredSkills: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
      eligibility: z.string().trim().max(300).default(''),
      availabilityExpectation: z.string().trim().max(120).default(''),
      deadlineDate: z.string().trim().nullable().optional(),
      projectSlug: z.string().trim().nullable().optional(),
      organizationId: z.string().trim().nullable().optional(),
      status: z.enum(['draft', 'published']).default('published'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid opportunity.' });
      return;
    }
    let validatedProjectSlug: string | null = null;
    let linkedProjectId: string | null = null;
    if (parsed.data.projectSlug) {
      const meta = store.getProjectMetaBySlug(parsed.data.projectSlug);
      if (!meta) {
        res.status(404).json({ error: 'Referenced project not found.' });
        return;
      }
      const projRole = store.getUserRoleInProject(meta.project.id, user.id);
      if (projRole !== 'owner' && projRole !== 'maintainer' && !isAdminOrMod(user)) {
        res.status(403).json({ error: 'Only project owners or maintainers can post opportunities linked to that project.' });
        return;
      }
      validatedProjectSlug = meta.project.slug;
      linkedProjectId = meta.project.id;
    }
    let validatedOrgId: string | null = null;
    if (parsed.data.organizationId) {
      const org = organizations.find((o) => o.id === parsed.data.organizationId);
      if (!org) {
        res.status(404).json({ error: 'Referenced organization not found.' });
        return;
      }
      if (!canManageOrganization(getOrgRole(org.id, user.id)) && !isAdminOrMod(user)) {
        res.status(403).json({ error: 'Only organization owners or admins can post opportunities for that organization.' });
        return;
      }
      validatedOrgId = org.id;
    }
    const record: OpportunityRecord = {
      id: `opp-${crypto.randomUUID()}`,
      organizationId: validatedOrgId,
      projectSlug: validatedProjectSlug,
      createdByUserId: user.id,
      title: parsed.data.title,
      roleTitle: parsed.data.roleTitle,
      compensationType: parsed.data.compensationType,
      compensationSummary: parsed.data.compensationSummary,
      description: parsed.data.description,
      requiredSkills: parsed.data.requiredSkills,
      eligibility: parsed.data.eligibility,
      availabilityExpectation: parsed.data.availabilityExpectation,
      deadlineDate: parsed.data.deadlineDate ?? null,
      status: parsed.data.status,
      createdAt: new Date().toISOString(),
    };
    opportunities.unshift(record);
    audit(user, linkedProjectId, 'opportunity.created', 'opportunity', record.id);
    res.status(201).json({ opportunity: record });
  });

  app.patch('/api/opportunities/:id/status', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const opp = opportunities.find((o) => o.id === req.params.id);
    if (!opp) {
      res.status(404).json({ error: 'Opportunity not found.' });
      return;
    }
    const canManageLinkedOrg = opp.organizationId ? canManageOrganization(getOrgRole(opp.organizationId, user.id)) : false;
    if (opp.createdByUserId !== user.id && !canManageLinkedOrg && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only the opportunity owner can change its status.' });
      return;
    }
    const nextStatus = req.body?.status as OpportunityStatus;
    if (!['draft', 'published', 'paused', 'closed', 'archived'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    if (!canTransitionOpportunityStatus(opp.status, nextStatus)) {
      res.status(409).json({ error: `Cannot transition opportunity from ${opp.status} to ${nextStatus}.` });
      return;
    }
    opp.status = nextStatus;
    audit(user, null, `opportunity.status_${nextStatus}`, 'opportunity', opp.id);
    res.json({ opportunity: opp });
  });

  app.post('/api/opportunities/:id/apply', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const opp = opportunities.find((o) => o.id === req.params.id);
    if (!opp || opp.status !== 'published') {
      res.status(404).json({ error: 'Opportunity is not accepting applications.' });
      return;
    }
    if (applications.some((a) => a.opportunityId === opp.id && a.applicantUserId === user.id)) {
      res.status(409).json({ error: 'You have already applied to this opportunity.' });
      return;
    }
    const coverNote = String(req.body?.coverNote ?? '').trim();
    if (coverNote.length < 10) {
      res.status(400).json({ error: 'Provide a short note (at least 10 characters).' });
      return;
    }
    const now = new Date().toISOString();
    const record: ApplicationRecord = {
      id: `app-${crypto.randomUUID()}`,
      opportunityId: opp.id,
      applicantUserId: user.id,
      applicantUsername: user.username,
      applicantDisplayName: user.displayName,
      coverNote,
      evidenceSummary: String(req.body?.evidenceSummary ?? '').trim().slice(0, 600),
      status: 'submitted',
      shortlisted: false,
      reviewerFeedback: '',
      createdAt: now,
      updatedAt: now,
    };
    applications.unshift(record);
    store.pushNotification(
      opp.createdByUserId,
      'system',
      `${user.displayName} applied for "${opp.title}".`,
      '/opportunities'
    );
    res.status(201).json({ application: record });
  });

  app.get('/api/opportunities/:id/applications', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const opp = opportunities.find((o) => o.id === req.params.id);
    if (!opp) {
      res.status(404).json({ error: 'Opportunity not found.' });
      return;
    }
    const canManageLinkedOrg = opp.organizationId ? canManageOrganization(getOrgRole(opp.organizationId, user.id)) : false;
    if (opp.createdByUserId !== user.id && !canManageLinkedOrg && !isAdminOrMod(user)) {
      res.json({ applications: applications.filter((a) => a.opportunityId === opp.id && a.applicantUserId === user.id) });
      return;
    }
    res.json({ applications: applications.filter((a) => a.opportunityId === opp.id) });
  });

  app.post('/api/opportunities/:id/applications/:appId/review', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const opp = opportunities.find((o) => o.id === req.params.id);
    if (!opp) {
      res.status(404).json({ error: 'Opportunity not found.' });
      return;
    }
    const canManageLinkedOrg = opp.organizationId ? canManageOrganization(getOrgRole(opp.organizationId, user.id)) : false;
    if (opp.createdByUserId !== user.id && !canManageLinkedOrg && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only the opportunity owner or org manager can review applications.' });
      return;
    }
    const appRecord = applications.find((a) => a.id === req.params.appId && a.opportunityId === opp.id);
    if (!appRecord) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const nextStatus = req.body?.status;
    if (!['shortlisted', 'accepted', 'rejected'].includes(nextStatus)) {
      res.status(400).json({ error: 'Choose shortlisted, accepted, or rejected.' });
      return;
    }
    appRecord.status = nextStatus;
    appRecord.shortlisted = nextStatus === 'shortlisted' || nextStatus === 'accepted';
    appRecord.reviewerFeedback = String(req.body?.reviewerFeedback ?? '').trim().slice(0, 600);
    appRecord.updatedAt = new Date().toISOString();

    let joinedProjectSlug: string | null = null;
    if (nextStatus === 'accepted' && opp.projectSlug) {
      const meta = store.getProjectMetaBySlug(opp.projectSlug);
      if (meta && !store.getUserRoleInProject(meta.project.id, appRecord.applicantUserId)) {
        store.addActiveMemberFromInvite(meta.project.id, appRecord.applicantUserId, 'contributor');
        joinedProjectSlug = meta.project.slug;
      }
    }
    const msg =
      nextStatus === 'accepted' && joinedProjectSlug
        ? `Your application for "${opp.title}" was accepted and you joined ${joinedProjectSlug} as a contributor.`
        : `Your application for "${opp.title}" was updated to ${nextStatus}.`;
    store.pushNotification(
      appRecord.applicantUserId,
      'system',
      msg,
      joinedProjectSlug ? `/projects/${joinedProjectSlug}` : '/opportunities'
    );
    audit(user, null, `opportunity.application_${nextStatus}`, 'application', appRecord.id);
    res.json({ application: appRecord, joinedProjectSlug });
  });

  app.get('/api/talent/preferences', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      preferences: talentPrefs.get(user.id) ?? {
        userId: user.id,
        discoverable: false,
        desiredRoles: [],
        compensationPreferences: [],
        showVerifiedOnly: false,
        updatedAt: new Date().toISOString(),
      },
    });
  });

  app.put('/api/talent/preferences', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const pref: TalentPreferenceRecord = {
      userId: user.id,
      discoverable: Boolean(req.body?.discoverable),
      desiredRoles: Array.isArray(req.body?.desiredRoles)
        ? req.body.desiredRoles.map((s: unknown) => String(s).trim()).filter(Boolean).slice(0, 8)
        : [],
      compensationPreferences: Array.isArray(req.body?.compensationPreferences)
        ? req.body.compensationPreferences.map((s: unknown) => String(s).trim()).filter(Boolean).slice(0, 5)
        : [],
      showVerifiedOnly: Boolean(req.body?.showVerifiedOnly),
      updatedAt: new Date().toISOString(),
    };
    talentPrefs.set(user.id, pref);
    res.json({ preferences: pref });
  });

  app.get('/api/talent/discover', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const skillFilter = typeof req.query.skill === 'string'
      ? req.query.skill.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const results = Array.from(talentPrefs.values())
      .filter((p) => p.discoverable)
      .map((p) => {
        const dev = store.findUserById(p.userId);
        if (!dev || dev.deactivatedAt) return null;
        const counts = store.getUserContributionCounts(dev.id);
        const match = explainTalentMatch({
          requiredSkills: skillFilter,
          declaredSkills: dev.skills,
          verifiedContributionCount: counts.maintainerApproved,
        });
        return {
          username: dev.username,
          displayName: dev.displayName,
          skills: dev.skills,
          desiredRoles: p.desiredRoles,
          availability: dev.availability,
          verifiedContributions: counts.maintainerApproved,
          matchExplanation: match.explanation,
          score: match.score,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => b.score - a.score);
    res.json({
      developers: results,
      note: 'Only developers who explicitly opted into talent discovery appear here.',
    });
  });

  // --- WORKSTREAM 5: Provider-Independent AI Assistant ---
  const aiRateLog = new Map<string, number[]>();

  function checkAiRateLimit(userId: string, taskId: string, maxPerHour: number): boolean {
    const now = Date.now();
    const cutoff = now - 60 * 60 * 1000;
    const key = `${userId}:${taskId}`;
    const recent = (aiRateLog.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxPerHour) {
      aiRateLog.set(key, recent);
      return false;
    }
    recent.push(now);
    aiRateLog.set(key, recent);
    return true;
  }

  app.get('/api/ai/status', (_req, res) => {
    const cfg = resolveAiConfig();
    res.json({
      configured: cfg.configured && cfg.adapterReady,
      provider: cfg.provider,
      model: cfg.model,
      adapterReady: cfg.adapterReady,
      capabilitiesCount: AI_CAPABILITY_REGISTRY.length,
      safeguards: AI_SAFEGUARDS,
      message:
        cfg.configured && cfg.adapterReady
          ? `Server-side ${cfg.provider} adapter is active (${cfg.model}).`
          : cfg.configured
            ? `Provider "${cfg.provider}" credentials detected, but only the Gemini SDK adapter is currently bound.`
            : 'AI provider is not configured. Add GEMINI_API_KEY (or AI_PROVIDER + AI_API_KEY) in server environment secrets to enable live AI generation. No responses are fabricated.',
    });
  });

  app.get('/api/ai/tasks', (_req, res) => {
    res.json({ capabilities: AI_CAPABILITY_REGISTRY, safeguards: AI_SAFEGUARDS });
  });

  app.post('/api/ai/execute', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const taskId = String(req.body?.taskId ?? '').trim();
    const spec = AI_CAPABILITY_REGISTRY.find((c) => c.id === taskId);
    if (!spec) {
      res.status(400).json({ error: 'Unknown AI capability.' });
      return;
    }
    const includePrivateContext = req.body?.includePrivateContext === true;
    const authorizedByUser = req.body?.authorizedByUser === true;
    const rawSlug = typeof req.body?.projectSlug === 'string' ? req.body.projectSlug.trim() : '';
    if (spec.requiresProjectContext && !includePrivateContext) {
      res.status(400).json({
        error: 'This capability requires an authorized project context.',
        code: 'PROJECT_CONTEXT_REQUIRED',
      });
      return;
    }
    if (includePrivateContext && !authorizedByUser) {
      res.status(403).json({ error: 'Explicit user authorization is required before sending private project context to an AI provider.' });
      return;
    }
    if (includePrivateContext && !rawSlug) {
      res.status(400).json({
        error: 'Choose a project before sharing private project context.',
        code: 'PROJECT_SLUG_REQUIRED',
      });
      return;
    }
    const cfg = resolveAiConfig();
    if (!cfg.configured || !cfg.apiKey) {
      res.status(501).json({
        configured: false,
        status: 'unconfigured',
        taskId: spec.id,
        error: 'No AI provider credentials are configured on this server (GEMINI_API_KEY or AI_PROVIDER / AI_API_KEY). Draftwork does not fabricate AI outputs.',
      });
      return;
    }
    if (!cfg.adapterReady || cfg.provider !== 'gemini' || !cfg.model) {
      res.status(501).json({
        configured: true,
        status: 'adapter_pending',
        taskId: spec.id,
        error: `Provider "${cfg.provider}" credentials detected. Bind the server-side SDK adapter in server/aiAdapter.ts to execute live calls.`,
      });
      return;
    }
    const prompt = String(req.body?.prompt ?? '').trim();
    if (prompt.length < 3) {
      res.status(400).json({ error: 'Enter a prompt of at least 3 characters.' });
      return;
    }
    if (prompt.length > 12000) {
      res.status(400).json({ error: 'Prompt is too long (maximum 12,000 characters).' });
      return;
    }
    if (!checkAiRateLimit(user.id, spec.id, spec.maxRequestsPerHour)) {
      res.status(429).json({
        error: `Hourly rate limit reached for "${spec.label}" (${spec.maxRequestsPerHour}/hr).`,
      });
      return;
    }

    let projectContext: string | null = null;
    if (includePrivateContext && authorizedByUser && rawSlug) {
      const detail = store.getProjectDetail(rawSlug, user.id);
      if (!detail) {
        res.status(404).json({ error: 'Referenced project not found or not accessible.' });
        return;
      }
      const role = store.getUserRoleInProject(detail.id, user.id);
      if (!role && !isAdminOrMod(user)) {
        res.status(403).json({ error: 'You must be a member of that project to send its private context.' });
        return;
      }
      const taskSummary = detail.tasks
        .slice(0, 12)
        .map((t) => `- [${t.status}] ${t.title}`)
        .join('\n');
      const milestoneSummary = detail.milestones
        .slice(0, 8)
        .map((m) => `- [${m.status}] ${m.title}`)
        .join('\n');
      projectContext = [
        `Project: ${detail.name} (${detail.slug})`,
        `Maturity: ${detail.maturityLevel}`,
        `Summary: ${detail.shortDescription}`,
        `Description: ${detail.fullDescription.slice(0, 2000)}`,
        detail.goals.length ? `Goals:\n${detail.goals.map((g) => `- ${g}`).join('\n')}` : '',
        milestoneSummary ? `Milestones:\n${milestoneSummary}` : '',
        taskSummary ? `Recent Tasks:\n${taskSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }

    const result = await runGeminiCapability({
      spec,
      prompt,
      projectContext,
      apiKey: cfg.apiKey,
      model: cfg.model,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, taskId: spec.id });
      return;
    }
    audit(user, null, 'ai.capability_executed', 'ai_task', spec.id);
    res.json({
      configured: true,
      status: 'completed',
      provider: result.provider,
      model: result.model,
      taskId: spec.id,
      taskLabel: spec.label,
      output: result.text,
      reviewRequired: true,
      generatedAt: new Date().toISOString(),
    });
  });

  // --- WORKSTREAM 6: Automations, Scoped API Keys & Integration Health ---
  app.get('/api/projects/:slug/automations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (!role && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only project members or administrators can view project automations.' });
      return;
    }
    const items = automations.filter((a) => a.projectId === meta.project.id);
    res.json({
      automations: items,
      executions: automationExecs.filter((e) => items.some((i) => i.id === e.automationId)).slice(0, 25),
    });
  });

  app.post('/api/projects/:slug/automations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (role !== 'owner' && role !== 'maintainer') {
      res.status(403).json({ error: 'Only project owners and maintainers can create automations.' });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 3) {
      res.status(400).json({ error: 'Provide an automation name.' });
      return;
    }
    const record: AutomationRecord = {
      id: `auto-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      name,
      triggerEvent: String(req.body?.triggerEvent ?? 'contribution_submitted'),
      actionType: String(req.body?.actionType ?? 'notify_maintainers'),
      isEnabled: Boolean(req.body?.isEnabled),
      requireConfirmation: req.body?.requireConfirmation !== false,
      createdAt: new Date().toISOString(),
    };
    automations.unshift(record);
    audit(user, meta.project.id, 'automation.created', 'automation', record.id);
    res.status(201).json({ automation: record });
  });

  app.post('/api/projects/:slug/automations/:id/dry-run', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (role !== 'owner' && role !== 'maintainer' && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only project owners or maintainers can run automation dry runs.' });
      return;
    }
    const rule = automations.find((a) => a.id === req.params.id && a.projectId === meta.project.id);
    if (!rule) {
      res.status(404).json({ error: 'Automation rule not found.' });
      return;
    }
    const sim = simulateAutomationDryRun(rule);
    const exec: AutomationExecRecord = {
      id: `aex-${crypto.randomUUID()}`,
      automationId: rule.id,
      mode: 'dry_run',
      status: sim.wouldExecute ? 'simulated' : 'skipped',
      summary: sim.summary,
      executedAt: new Date().toISOString(),
    };
    automationExecs.unshift(exec);
    res.json({ result: exec });
  });

  app.delete('/api/projects/:slug/automations/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (role !== 'owner' && role !== 'maintainer' && !isAdminOrMod(user)) {
      res.status(403).json({ error: 'Only project owners or maintainers can delete automations.' });
      return;
    }
    const idx = automations.findIndex((a) => a.id === req.params.id && a.projectId === meta.project.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Automation rule not found.' });
      return;
    }
    const [removed] = automations.splice(idx, 1);
    audit(user, meta.project.id, 'automation.deleted', 'automation', removed.id);
    res.json({ ok: true, id: removed.id });
  });

  app.get('/api/api-keys', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      allowedScopes: ALLOWED_API_KEY_SCOPES,
      keys: apiKeys
        .filter((k) => k.userId === user.id)
        .map(({ keyHash: _hash, ...safe }) => safe),
    });
  });

  app.post('/api/api-keys', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const label = String(req.body?.label ?? '').trim();
    if (label.length < 2 || label.length > 64) {
      res.status(400).json({ error: 'Provide a label between 2 and 64 characters.' });
      return;
    }
    const requestedScopes: string[] = Array.isArray(req.body?.scopes)
      ? req.body.scopes.filter((s: unknown) => ALLOWED_API_KEY_SCOPES.includes(String(s) as (typeof ALLOWED_API_KEY_SCOPES)[number]))
      : ['read:projects'];
    const generated = await generateScopedApiKey();
    const record: ApiKeyRecord = {
      id: `ak-${crypto.randomUUID()}`,
      userId: user.id,
      label,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: requestedScopes.length > 0 ? requestedScopes : ['read:projects'],
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    apiKeys.unshift(record);
    audit(user, null, 'api_key.created', 'api_key', record.id);
    const { keyHash: _hash, ...safe } = record;
    res.status(201).json({
      key: safe,
      plaintextKeyOnce: generated.plaintextKey,
      warning: 'Copy this key now. Only its SHA-256 hash is stored and it cannot be shown again.',
    });
  });

  app.delete('/api/api-keys/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const key = apiKeys.find((k) => k.id === req.params.id && k.userId === user.id);
    if (!key) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    key.revokedAt = new Date().toISOString();
    audit(user, null, 'api_key.revoked', 'api_key', key.id);
    res.json({ ok: true, revokedAt: key.revokedAt });
  });

  app.get('/api/integrations/health', (_req, res) => {
    const emailCfg = resolveEmailConfig(process.env);
    const aiCfg = resolveAiConfig();
    const gmailConfigured = Boolean(
      process.env.GMAIL_CLIENT_ID &&
        process.env.GMAIL_CLIENT_SECRET &&
        process.env.GMAIL_REFRESH_TOKEN &&
        process.env.EMAIL_FROM_ADDRESS,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      runtime: 'preview-express',
      database: 'In-memory relational preview store (Cloudflare D1 migration ready)',
      githubOAuth: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) ? 'configured' : 'not configured',
      githubWebhooks: Boolean(process.env.GITHUB_WEBHOOK_SECRET) ? 'configured' : 'not configured',
      turnstile: Boolean(process.env.TURNSTILE_SECRET_KEY) ? 'configured' : 'not configured',
      emailDelivery: emailCfg.configured ? 'configured' : 'not configured',
      emailProvider: emailCfg.configured ? emailCfg.provider : 'not configured',
      emailGmail: gmailConfigured ? 'configured' : 'not configured',
      emailResend: Boolean(process.env.RESEND_API_KEY) ? 'configured' : 'not configured',
      aiProvider: aiCfg.configured && aiCfg.adapterReady ? 'configured' : 'not configured',
      r2: 'not configured',
      r2Storage: 'not configured',
      realtime: 'unconfigured',
      discordWebhook: 'not configured',
      slackWebhook: 'not configured',
      calendarSync: 'not configured',
    });
  });

  // --- WORKSTREAM 7 & 8: Admin, Analytics, Governance, Readiness ---
  app.get('/api/notices/active', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ notices: notices.filter((n) => n.isActive) });
  });

  app.get('/api/health/ready', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ready',
      db: true,
      timestamp: new Date().toISOString(),
      runtime: 'preview-express',
      securityHeaders: SECURITY_HEADER_ASSESSMENT,
    });
  });

  app.get('/api/admin/overview', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    const snap = store.getV3AggregateStats();
    res.json({
      totals: {
        users: snap.users,
        deactivatedUsers: snap.deactivatedUsers,
        demoUsers: snap.demoUsers,
        projects: snap.projects,
        communityPosts: snap.communityPosts,
        organizations: organizations.length,
        opportunities: opportunities.length,
        openReports: snap.openReports,
      },
      network: {
        spaces: 0,
        events: 0,
        connections: 0,
        openReports: 0,
        dmConversations: 0,
      },
      marketplace: {
        serviceListings: 0,
        openDisputes: 0,
      },
      roleBreakdown: snap.roleBreakdown,
      maturityBreakdown: snap.maturityBreakdown,
      verificationBreakdown: snap.verificationBreakdown,
      activeNoticesCount: notices.filter((n) => n.isActive).length,
      securityHeaders: SECURITY_HEADER_ASSESSMENT,
    });
  });

  app.get('/api/admin/users', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    const limit = Number.parseInt(String(req.query.limit ?? '50'), 10) || 50;
    const offset = Number.parseInt(String(req.query.offset ?? '0'), 10) || 0;
    const listing = store.listAdminUsers({
      q: typeof req.query.q === 'string' ? req.query.q : '',
      role: typeof req.query.role === 'string' ? req.query.role : '',
      status: typeof req.query.status === 'string' ? req.query.status : '',
      limit,
      offset,
    });
    res.json({ users: listing.users, total: listing.total, limit, offset, restrictions });
  });

  app.patch('/api/admin/users/:userId/role', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can update account roles.' });
      return;
    }
    const nextRole = String(req.body?.role ?? '');
    if (nextRole !== 'user' && nextRole !== 'moderator' && nextRole !== 'admin') {
      res.status(400).json({ error: 'Role must be user, moderator, or admin.' });
      return;
    }
    if (req.params.userId === user.id && nextRole !== 'admin') {
      res.status(400).json({ error: 'Administrators cannot remove their own administrator role.' });
      return;
    }
    const result = store.setUserPlatformRole(req.params.userId, nextRole);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    audit(user, null, `admin.role_changed_${nextRole}`, 'user', req.params.userId);
    res.json({ ok: true, userId: req.params.userId, role: nextRole });
  });

  app.post('/api/admin/users/:userId/restrict', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can restrict accounts.' });
      return;
    }
    if (req.params.userId === user.id) {
      res.status(400).json({ error: 'Administrators cannot restrict their own account.' });
      return;
    }
    const target = store.findUserById(req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 8) {
      res.status(400).json({ error: 'Provide a clear moderation reason (at least 8 characters).' });
      return;
    }
    const record: RestrictionRecord = {
      id: `rst-${crypto.randomUUID()}`,
      userId: target.id,
      reason,
      restrictionType: req.body?.restrictionType === 'suspended' ? 'suspended' : 'posting_paused',
      restrictedByUsername: user.username,
      restoredAt: null,
      createdAt: new Date().toISOString(),
    };
    restrictions.unshift(record);
    audit(user, null, `admin.user_${record.restrictionType}`, 'user', target.id);
    res.status(201).json({ restriction: record });
  });

  app.post('/api/admin/users/:userId/restore', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can restore restricted accounts.' });
      return;
    }
    const restoredAt = new Date().toISOString();
    let restoredCount = 0;
    for (const r of restrictions) {
      if (r.userId === req.params.userId && !r.restoredAt) {
        r.restoredAt = restoredAt;
        restoredCount += 1;
      }
    }
    audit(user, null, 'admin.user_restored', 'user', req.params.userId);
    res.json({ ok: true, userId: req.params.userId, restoredCount, restoredAt });
  });

  app.get('/api/admin/users/:userId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    const target = store.findUserById(req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({
      user: {
        id: target.id,
        username: target.username,
        display_name: target.displayName,
        email: target.email,
        bio: target.bio,
        location: target.location,
        platform_role: target.platformRole,
        availability: target.availability,
        is_demo: target.isDemo ? 1 : 0,
        email_verified_at: target.emailVerified ? target.createdAt : null,
        deactivated_at: target.deactivatedAt ?? null,
        created_at: target.createdAt,
        updated_at: target.updatedAt,
      },
      activity: store.getAdminUserActivity(target.id),
      restrictions: restrictions.filter((r) => r.userId === target.id),
      auditLogs: [],
    });
  });

  app.get('/api/admin/users/:userId/sessions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can inspect active sessions.' });
      return;
    }
    const target = store.findUserById(req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ sessions: store.listUserSessions(target.id) });
  });

  app.delete('/api/admin/users/:userId/sessions/:sessionId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can revoke sessions.' });
      return;
    }
    const removed = store.revokeSessionById(req.params.userId, req.params.sessionId);
    if (!removed) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    audit(user, null, 'admin.session_revoked', 'session', req.params.sessionId);
    res.json({ ok: true });
  });

  app.post('/api/admin/users/:userId/sessions/revoke-all', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can revoke sessions.' });
      return;
    }
    const target = store.findUserById(req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const revokedCount = store.revokeAllSessionsCount(target.id);
    audit(user, null, 'admin.sessions_revoked_all', 'user', target.id);
    res.json({ ok: true, revokedCount });
  });

  app.post('/api/admin/users/:userId/deactivate', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can deactivate accounts.' });
      return;
    }
    if (req.params.userId === user.id) {
      res.status(400).json({ error: 'Administrators cannot deactivate their own account from this panel.' });
      return;
    }
    const confirmation = String(req.body?.confirmation ?? '').trim();
    const reason = String(req.body?.reason ?? '').trim();
    if (confirmation !== 'DEACTIVATE') {
      res.status(400).json({ error: 'Type DEACTIVATE to confirm account deactivation.' });
      return;
    }
    if (reason.length < 8) {
      res.status(400).json({ error: 'Provide a deactivation reason of at least 8 characters.' });
      return;
    }
    const result = store.adminDeactivateUser(req.params.userId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    audit(user, null, 'admin.user_deactivated', 'user', req.params.userId);
    res.json({ ok: true, userId: req.params.userId, deactivatedAt: result.deactivatedAt, revokedSessions: result.revokedSessions });
  });

  app.post('/api/admin/users/:userId/reactivate', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can reactivate accounts.' });
      return;
    }
    const result = store.adminReactivateUser(req.params.userId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    audit(user, null, 'admin.user_reactivated', 'user', req.params.userId);
    res.json({ ok: true, userId: req.params.userId });
  });

  app.get('/api/admin/organizations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? '25'), 10) || 25, 1), 100);
    const offset = Math.max(Number.parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
    const filtered = organizations.filter((org) => {
      if (!q) return true;
      return org.name.toLowerCase().includes(q) || org.slug.toLowerCase().includes(q);
    });
    res.json({
      total: filtered.length,
      organizations: filtered.slice(offset, offset + limit).map((org) => ({
        id: org.id,
        slug: org.slug,
        name: org.name,
        orgType: org.orgType,
        memberCount: orgMembers.filter((m) => m.organizationId === org.id).length,
        teamCount: orgTeams.filter((t) => t.organizationId === org.id).length,
        projectCount: Array.from(orgProjects.values()).filter((orgId) => orgId === org.id).length,
        createdAt: org.createdAt,
      })),
    });
  });

  app.get('/api/admin/notices', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    res.json({ notices });
  });

  app.post('/api/admin/notices', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can publish platform notices.' });
      return;
    }
    const title = String(req.body?.title ?? '').trim();
    const body = String(req.body?.body ?? '').trim();
    if (title.length < 3 || body.length < 5) {
      res.status(400).json({ error: 'Provide a notice title and body.' });
      return;
    }
    const notice: PlatformNoticeRecord = {
      id: `ntc-${crypto.randomUUID()}`,
      title,
      body,
      severity: ['info', 'warning', 'maintenance'].includes(req.body?.severity) ? req.body.severity : 'info',
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    notices.unshift(notice);
    audit(user, null, 'admin.notice_published', 'notice', notice.id);
    res.status(201).json({ notice });
  });

  app.patch('/api/admin/notices/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can update platform notices.' });
      return;
    }
    const existing = notices.find((n) => n.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim().length >= 3) existing.title = req.body.title.trim();
    if (typeof req.body?.body === 'string' && req.body.body.trim().length >= 5) existing.body = req.body.body.trim();
    if (['info', 'warning', 'maintenance'].includes(req.body?.severity)) existing.severity = req.body.severity;
    if (typeof req.body?.isActive === 'boolean') existing.isActive = req.body.isActive;
    audit(user, null, existing.isActive ? 'admin.notice_updated' : 'admin.notice_archived', 'notice', existing.id);
    res.json({ notice: existing });
  });

  app.delete('/api/admin/notices/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only platform administrators can delete platform notices.' });
      return;
    }
    const idx = notices.findIndex((n) => n.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }
    notices.splice(idx, 1);
    audit(user, null, 'admin.notice_deleted', 'notice', req.params.id);
    res.json({ ok: true, id: req.params.id });
  });

  app.get('/api/admin/email-status', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    const health = getEmailProviderHealth(process.env);
    const config = resolveEmailConfig(process.env);
    res.json({
      ...health,
      fromAddress: config.fromAddress || null,
      fromName: config.fromName || null,
      appPublicUrl: config.appPublicUrl || null,
      resendConfigured: Boolean(process.env.RESEND_API_KEY),
    });
  });

  app.get('/api/admin/system-health', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    res.json({
      status: 'healthy',
      runtime: 'preview-express',
      environment: process.env.NODE_ENV ?? 'development',
      sessionTransport: process.env.SESSION_TRANSPORT ?? 'dual',
      database: {
        connected: true,
        latencyMs: 0,
        appliedMigrations: 18,
        latestMigration: '0018_gmail_oauth_launch_tickets.sql',
        tableCount: 0,
      },
      activeSessions: 0,
      bindings: {
        d1: false,
        r2: false,
        turnstile: Boolean(process.env.TURNSTILE_SECRET_KEY),
        githubOAuth: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
        githubWebhooks: Boolean(process.env.GITHUB_WEBHOOK_SECRET),
        aiProvider: Boolean((process.env.AI_PROVIDER && process.env.AI_API_KEY) || process.env.GEMINI_API_KEY),
      },
      securityHeaders: SECURITY_HEADER_ASSESSMENT,
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/admin/security-events', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isAdminOrMod(user)) {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    res.json({
      summary: {
        activeRestrictions: restrictions.filter((r) => !r.restoredAt).length,
        activeSessions: store.countActiveSessions(),
        gmailLaunchTicketsIssued: 0,
      },
      events: [],
    });
  });

  return {
    recordPostRevision(postId: string, title: string, content: string, editor: string) {
      const list = postRevisions.get(postId) ?? [];
      list.unshift({
        version: list.length + 1,
        title,
        content,
        editor,
        createdAt: new Date().toISOString(),
      });
      postRevisions.set(postId, list.slice(0, 20));
    },
  };
}
