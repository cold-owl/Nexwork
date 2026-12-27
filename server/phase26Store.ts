import crypto from 'node:crypto';
import type express from 'express';
import { z } from 'zod';
import {
  DEFAULT_ONBOARDING_ITEMS,
  getTaskBlockingState,
  wouldCreateTaskCycle,
  type ReactionKind,
} from '../src/lib/phase2.ts';
import {
  DEFAULT_TASK_TEMPLATES,
  validateAttachmentMeta,
  validateMermaidSyntax,
  type AdrStatus,
  type ChangelogKind,
  type RfcStatus,
} from '../src/lib/phase3.ts';
import {
  buildGithubOAuthUrl,
  generatePkceChallenge,
  parseGithubRepoUrl,
  verifyGithubWebhookSignature,
} from '../src/lib/phase4.ts';
import { sha256Hex } from '../src/lib/phase5.ts';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from '../src/lib/phase6.ts';
import type { MemberRole, PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';

interface InviteRecord {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  inviterId: string;
  inviterUsername: string;
  inviteeUserId: string;
  inviteeUsername: string;
  inviteeDisplayName: string;
  role: 'maintainer' | 'reviewer' | 'contributor' | 'designer' | 'researcher';
  message: string;
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'expired';
  expiresAt: string;
  respondedAt: string | null;
  createdAt: string;
}

interface DependencyRecord {
  id: string;
  projectId: string;
  taskId: string;
  dependsOnTaskId: string;
  createdByUserId: string;
  createdAt: string;
}

interface OnboardingRecord {
  id: string;
  projectId: string;
  title: string;
  description: string;
  sortOrder: number;
  isRequired: boolean;
  createdAt: string;
}

interface DocRecord {
  id: string;
  projectId: string;
  section: string;
  title: string;
  slug: string;
  contentMarkdown: string;
  sortOrder: number;
  authorId: string;
  authorUsername: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AdrRecord {
  id: string;
  projectId: string;
  adrNumber: number;
  title: string;
  status: AdrStatus;
  context: string;
  problem: string;
  decision: string;
  alternatives: string;
  consequences: string;
  relatedAdrIds: string[];
  authorId: string;
  createdAt: string;
  updatedAt: string;
}

interface RfcRecord {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  bodyMarkdown: string;
  status: RfcStatus;
  authorId: string;
  createdAt: string;
  updatedAt: string;
}

interface ChangelogRecord {
  id: string;
  projectId: string;
  versionLabel: string;
  title: string;
  summary: string;
  kind: ChangelogKind;
  source: 'manual' | 'github_release';
  publishedAt: string;
  authorId: string;
  createdAt: string;
}

interface AttachmentMetaRecord {
  id: string;
  projectId: string;
  originalName: string;
  objectKey: string;
  mimeType: string;
  sizeBytes: number;
  visibility: 'public' | 'project' | 'maintainer';
  storageBackend: 'r2_pending' | 'r2';
  createdAt: string;
}

interface GithubRepoLink {
  projectId: string;
  owner: string;
  repo: string;
  repoUrl: string;
  syncStatus: 'unconfigured' | 'linked';
  linkedAt: string;
}

interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorUsername: string;
  projectId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: string;
}

interface AsyncUpdateRecord {
  id: string;
  projectId: string;
  userId: string;
  username: string;
  displayName: string;
  completedSummary: string;
  workingOnSummary: string;
  blockedSummary: string;
  needsHelp: boolean;
  createdAt: string;
}

interface CoordinationPrefs {
  timezone: string;
  preferredHours: string;
  remoteCollaboration: boolean;
  openToMentorship: boolean;
  profileVisibility: 'public' | 'members_only';
  showContributionBreakdown: boolean;
  showContactLinks: boolean;
  updatedAt: string;
}

const DEFAULT_COORDINATION: CoordinationPrefs = {
  timezone: 'UTC',
  preferredHours: '',
  remoteCollaboration: true,
  openToMentorship: false,
  profileVisibility: 'public',
  showContributionBreakdown: true,
  showContactLinks: true,
  updatedAt: new Date().toISOString(),
};

const createInviteSchema = z.object({
  inviteeUserId: z.string().trim().min(1),
  role: z.enum(['maintainer', 'reviewer', 'contributor', 'designer', 'researcher']).default('contributor'),
  message: z.string().trim().max(500).optional().default(''),
});

const respondInviteSchema = z.object({
  decision: z.enum(['accepted', 'declined']),
});

const addDependencySchema = z.object({
  dependsOnTaskId: z.string().trim().min(1),
});

const reactSchema = z.object({
  reaction: z.enum(['helpful', 'agree', 'rocket', 'eyes']),
});

const createOnboardingSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(500).optional().default(''),
  isRequired: z.boolean().optional().default(true),
});

const createDocSchema = z.object({
  section: z.string().trim().min(1).max(48).default('Overview'),
  title: z.string().trim().min(2).max(120),
  contentMarkdown: z.string().max(20000).default(''),
});

const updateDocSchema = z.object({
  section: z.string().trim().min(1).max(48).optional(),
  title: z.string().trim().min(2).max(120).optional(),
  contentMarkdown: z.string().max(20000).optional(),
  archived: z.boolean().optional(),
});

const createAdrSchema = z.object({
  title: z.string().trim().min(3).max(140),
  status: z.enum(['proposed', 'accepted', 'deprecated', 'superseded']).default('proposed'),
  context: z.string().max(4000).default(''),
  problem: z.string().max(4000).default(''),
  decision: z.string().max(4000).default(''),
  alternatives: z.string().max(4000).default(''),
  consequences: z.string().max(4000).default(''),
  relatedAdrIds: z.array(z.string()).max(10).optional().default([]),
});

const createRfcSchema = z.object({
  title: z.string().trim().min(3).max(140),
  summary: z.string().max(500).default(''),
  bodyMarkdown: z.string().max(20000).default(''),
  status: z.enum(['draft', 'open', 'accepted', 'rejected', 'withdrawn']).default('draft'),
});

const createChangelogSchema = z.object({
  versionLabel: z.string().trim().min(1).max(40),
  title: z.string().trim().min(3).max(140),
  summary: z.string().max(2000).default(''),
  kind: z.enum(['feature', 'fix', 'breaking', 'docs', 'maintenance', 'release']).default('feature'),
  publishedAt: z.string().trim().optional(),
});

const createTaskTemplateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.enum(['bug', 'feature', 'research', 'design', 'testing', 'documentation', 'maintenance']),
  titlePrefix: z.string().trim().max(32).default(''),
  defaultDescription: z.string().max(2000).default(''),
  defaultDifficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
  defaultPriority: z.enum(['low', 'medium', 'high']).default('medium'),
  defaultLabels: z.array(z.string().trim().min(1).max(24)).max(6).default([]),
});

const updateReportSchema = z.object({
  status: z.enum(['open', 'reviewing', 'resolved', 'dismissed']),
});

const asyncUpdateSchema = z.object({
  completedSummary: z.string().trim().max(600).default(''),
  workingOnSummary: z.string().trim().max(600).default(''),
  blockedSummary: z.string().trim().max(600).default(''),
  needsHelp: z.boolean().default(false),
});

const linkRepoSchema = z.object({
  repoUrl: z.string().trim().min(10).max(240),
});

function isMaintainerRole(role: MemberRole | null): boolean {
  return role === 'owner' || role === 'maintainer';
}

function slugifyDocTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `doc-${Date.now()}`
  );
}

export interface Phase26Handle {
  logAudit: (actor: PublicUser | null, projectId: string | null, action: string, targetType: string, targetId: string) => void;
}

export function registerPhase26Routes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => PublicUser | null
): Phase26Handle {
  const invitations: InviteRecord[] = [];
  const dependencies: DependencyRecord[] = [];
  const watchers = new Map<string, Set<string>>(); // taskId -> Set<userId>
  const reactions = new Map<string, Map<ReactionKind, Set<string>>>(); // discussionId -> reaction -> Set<userId>
  const onboardingItems = new Map<string, OnboardingRecord[]>(); // projectId -> items
  const onboardingCompleted = new Map<string, Set<string>>(); // `${itemId}:${userId}` or userId -> Set<itemId>
  const docs: DocRecord[] = [];
  const adrs: AdrRecord[] = [];
  const rfcs: RfcRecord[] = [];
  const changelog: ChangelogRecord[] = [];
  const customTaskTemplates = new Map<string, Array<(typeof DEFAULT_TASK_TEMPLATES)[number]>>();
  const attachments: AttachmentMetaRecord[] = [];
  const githubRepos = new Map<string, GithubRepoLink>();
  const webhookDeliveries = new Set<string>();
  const webhookHistory: Array<{ deliveryId: string; eventType: string; signatureValid: boolean; status: string; receivedAt: string }> = [];
  const auditLogs: AuditLogEntry[] = [];
  const notifPrefs = new Map<string, NotificationPreferences>();
  const coordPrefs = new Map<string, CoordinationPrefs>();
  const asyncUpdates: AsyncUpdateRecord[] = [];

  function logAudit(actor: PublicUser | null, projectId: string | null, action: string, targetType: string, targetId: string) {
    auditLogs.unshift({
      id: `aud-${crypto.randomUUID()}`,
      actorUserId: actor?.id ?? null,
      actorUsername: actor?.username ?? 'system',
      projectId,
      action,
      targetType,
      targetId,
      createdAt: new Date().toISOString(),
    });
    if (auditLogs.length > 250) auditLogs.pop();
  }

  function ensureOnboardingSeed(projectId: string): OnboardingRecord[] {
    let list = onboardingItems.get(projectId);
    if (!list) {
      const now = new Date().toISOString();
      list = DEFAULT_ONBOARDING_ITEMS.map((item, idx) => ({
        id: `onb-${projectId}-${idx + 1}`,
        projectId,
        title: item.title,
        description: item.description,
        sortOrder: idx,
        isRequired: item.isRequired,
        createdAt: now,
      }));
      onboardingItems.set(projectId, list);
    }
    return list;
  }

  function ensureDefaultDoc(projectId: string, projectName: string, projectDescription: string, ownerUsername: string) {
    if (docs.some((d) => d.projectId === projectId)) return;
    const now = new Date().toISOString();
    docs.push({
      id: `doc-${projectId}-intro`,
      projectId,
      section: 'Overview',
      title: `${projectName} Architecture Overview`,
      slug: 'architecture-overview',
      contentMarkdown: `## Purpose\n${projectDescription}\n\n## Getting Started\nReview the open tasks and onboarding checklist in the Team tab before opening your first proposal.\n\n\`\`\`mermaid\nflowchart TD\nA[Contributor] -->|PR / Proposal| B[Maintainer Review]\nB -->|Approved| C[Project Workspace]\n\`\`\``,
      sortOrder: 0,
      authorId: 'system',
      authorUsername: ownerUsername,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  // --- Phase 2: User search & Project Invitations ---
  app.get('/api/users/search', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ users: store.searchActiveUsers(q) });
  });

  app.get('/api/invitations/mine', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const now = Date.now();
    const mine = invitations.map((inv) => {
      if (inv.status === 'pending' && new Date(inv.expiresAt).getTime() < now) {
        inv.status = 'expired';
      }
      return inv;
    }).filter((inv) => inv.inviteeUserId === user.id);
    res.json({ invitations: mine });
  });

  app.get('/api/projects/:slug/invitations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (!isMaintainerRole(role)) {
      res.status(403).json({ error: 'Only project owners and maintainers can view project invitations.' });
      return;
    }
    res.json({ invitations: invitations.filter((i) => i.projectId === meta.project.id) });
  });

  app.post('/api/projects/:slug/invitations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (!isMaintainerRole(role)) {
      res.status(403).json({ error: 'Only project owners and maintainers can invite collaborators.' });
      return;
    }
    const parsed = createInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid invitation payload.' });
      return;
    }
    const invitee = store.findUserById(parsed.data.inviteeUserId);
    if (!invitee || invitee.deactivatedAt) {
      res.status(404).json({ error: 'Invited user not found.' });
      return;
    }
    if (store.getUserRoleInProject(meta.project.id, invitee.id)) {
      res.status(409).json({ error: 'That user is already an active member of this project.' });
      return;
    }
    const existingPending = invitations.find(
      (i) => i.projectId === meta.project.id && i.inviteeUserId === invitee.id && i.status === 'pending'
    );
    if (existingPending) {
      res.status(409).json({ error: 'An active pending invitation already exists for this user.' });
      return;
    }
    const now = new Date();
    const record: InviteRecord = {
      id: `inv-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      projectSlug: meta.project.slug,
      projectName: meta.project.name,
      inviterId: user.id,
      inviterUsername: user.username,
      inviteeUserId: invitee.id,
      inviteeUsername: invitee.username,
      inviteeDisplayName: invitee.displayName,
      role: parsed.data.role,
      message: parsed.data.message,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString(),
      respondedAt: null,
      createdAt: now.toISOString(),
    };
    invitations.unshift(record);
    store.pushNotification(
      invitee.id,
      'invitation',
      `${user.displayName} invited you to join ${meta.project.name} as ${parsed.data.role}.`,
      `/dashboard`
    );
    logAudit(user, meta.project.id, 'invitation.sent', 'invitation', record.id);
    res.status(201).json({ invitation: record });
  });

  app.delete('/api/projects/:slug/invitations/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (!isMaintainerRole(role)) {
      res.status(403).json({ error: 'Only project owners and maintainers can withdraw invitations.' });
      return;
    }
    const inv = invitations.find((i) => i.id === req.params.id && i.projectId === meta.project.id);
    if (!inv) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    inv.status = 'withdrawn';
    inv.respondedAt = new Date().toISOString();
    logAudit(user, meta.project.id, 'invitation.withdrawn', 'invitation', inv.id);
    res.json({ invitation: inv });
  });

  app.post('/api/invitations/:id/respond', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = respondInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Choose accepted or declined.' });
      return;
    }
    const inv = invitations.find((i) => i.id === req.params.id);
    if (!inv || inv.inviteeUserId !== user.id) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (inv.status !== 'pending') {
      res.status(409).json({ error: `Invitation is already ${inv.status}.` });
      return;
    }
    if (new Date(inv.expiresAt).getTime() < Date.now()) {
      inv.status = 'expired';
      res.status(410).json({ error: 'This invitation has expired.' });
      return;
    }
    inv.status = parsed.data.decision;
    inv.respondedAt = new Date().toISOString();
    if (parsed.data.decision === 'accepted') {
      store.addActiveMemberFromInvite(inv.projectId, user.id, inv.role);
    }
    logAudit(user, inv.projectId, `invitation.${parsed.data.decision}`, 'invitation', inv.id);
    res.json({ invitation: inv });
  });

  // --- Phase 2: Task dependencies & watchers ---
  app.get('/api/projects/:slug/tasks/dependencies', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const projectEdges = dependencies.filter((d) => d.projectId === meta.project.id);
    const statusMap = new Map(meta.tasks.map((t) => [t.id, t.status]));
    const blockingByTask: Record<string, { blocked: boolean; blockerIds: string[]; incompleteBlockerIds: string[] }> = {};
    for (const t of meta.tasks) {
      blockingByTask[t.id] = getTaskBlockingState(t.id, projectEdges, statusMap);
    }
    const user = store.resolveSession(
      req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
    );
    const watchedTaskIds = user
      ? meta.tasks.filter((t) => watchers.get(t.id)?.has(user.id)).map((t) => t.id)
      : [];
    res.json({ dependencies: projectEdges, blockingByTask, watchedTaskIds });
  });

  app.post('/api/projects/:slug/tasks/:taskId/dependencies', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (!role) {
      res.status(403).json({ error: 'Join this project before editing task dependencies.' });
      return;
    }
    const parsed = addDependencySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid blocker task.' });
      return;
    }
    const taskIds = new Set(meta.tasks.map((t) => t.id));
    if (!taskIds.has(req.params.taskId) || !taskIds.has(parsed.data.dependsOnTaskId)) {
      res.status(400).json({ error: 'Both tasks must belong to the same project.' });
      return;
    }
    const projectEdges = dependencies.filter((d) => d.projectId === meta.project.id);
    if (wouldCreateTaskCycle(projectEdges, req.params.taskId, parsed.data.dependsOnTaskId)) {
      res.status(409).json({ error: 'Cannot add dependency: this creates a self-link or circular dependency.' });
      return;
    }
    if (projectEdges.some((e) => e.taskId === req.params.taskId && e.dependsOnTaskId === parsed.data.dependsOnTaskId)) {
      res.status(409).json({ error: 'This dependency already exists.' });
      return;
    }
    const record: DependencyRecord = {
      id: `dep-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      taskId: req.params.taskId,
      dependsOnTaskId: parsed.data.dependsOnTaskId,
      createdByUserId: user.id,
      createdAt: new Date().toISOString(),
    };
    dependencies.push(record);
    logAudit(user, meta.project.id, 'task.dependency_added', 'task_dependency', record.id);
    res.status(201).json({ dependency: record });
  });

  app.delete('/api/projects/:slug/tasks/:taskId/dependencies/:depId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(meta.project.id, user.id);
    if (!role) {
      res.status(403).json({ error: 'Join this project before removing dependencies.' });
      return;
    }
    const idx = dependencies.findIndex(
      (d) => d.id === req.params.depId && d.projectId === meta.project.id && d.taskId === req.params.taskId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Dependency not found.' });
      return;
    }
    const [removed] = dependencies.splice(idx, 1);
    logAudit(user, meta.project.id, 'task.dependency_removed', 'task_dependency', removed.id);
    res.json({ ok: true });
  });

  app.post('/api/projects/:slug/tasks/:taskId/watch', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta || !meta.tasks.some((t) => t.id === req.params.taskId)) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const set = watchers.get(req.params.taskId) ?? new Set<string>();
    let watching = false;
    if (set.has(user.id)) {
      set.delete(user.id);
    } else {
      set.add(user.id);
      watching = true;
    }
    watchers.set(req.params.taskId, set);
    res.json({ watching, count: set.size });
  });

  // --- Phase 2: Discussion reactions ---
  app.get('/api/projects/:slug/discussions/reactions', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const user = store.resolveSession(
      req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
    );
    const byDiscussion: Record<string, Record<string, { count: number; mine: boolean }>> = {};
    for (const d of meta.discussions) {
      const map = reactions.get(d.id);
      if (!map) continue;
      const entry: Record<string, { count: number; mine: boolean }> = {};
      for (const [kind, users] of map.entries()) {
        entry[kind] = { count: users.size, mine: Boolean(user && users.has(user.id)) };
      }
      byDiscussion[d.id] = entry;
    }
    res.json({ reactions: byDiscussion });
  });

  app.post('/api/projects/:slug/discussions/:discussionId/react', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta || !meta.discussions.some((d) => d.id === req.params.discussionId)) {
      res.status(404).json({ error: 'Discussion not found.' });
      return;
    }
    const parsed = reactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reaction.' });
      return;
    }
    const dMap = reactions.get(req.params.discussionId) ?? new Map<ReactionKind, Set<string>>();
    const users = dMap.get(parsed.data.reaction) ?? new Set<string>();
    let active = false;
    if (users.has(user.id)) {
      users.delete(user.id);
    } else {
      users.add(user.id);
      active = true;
    }
    dMap.set(parsed.data.reaction, users);
    reactions.set(req.params.discussionId, dMap);
    res.json({ reaction: parsed.data.reaction, active, count: users.size });
  });

  // --- Phase 2: Contributor onboarding checklists ---
  app.get('/api/projects/:slug/onboarding', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const items = ensureOnboardingSeed(meta.project.id);
    const user = store.resolveSession(
      req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
    );
    const doneSet = user ? onboardingCompleted.get(user.id) ?? new Set<string>() : new Set<string>();
    res.json({
      items: items.map((item) => ({
        ...item,
        completedByMe: doneSet.has(item.id),
      })),
    });
  });

  app.post('/api/projects/:slug/onboarding', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!isMaintainerRole(store.getUserRoleInProject(meta.project.id, user.id))) {
      res.status(403).json({ error: 'Only project owners and maintainers can customize onboarding items.' });
      return;
    }
    const parsed = createOnboardingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid onboarding item.' });
      return;
    }
    const list = ensureOnboardingSeed(meta.project.id);
    const record: OnboardingRecord = {
      id: `onb-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      title: parsed.data.title,
      description: parsed.data.description,
      sortOrder: list.length,
      isRequired: parsed.data.isRequired,
      createdAt: new Date().toISOString(),
    };
    list.push(record);
    res.status(201).json({ item: { ...record, completedByMe: false } });
  });

  app.post('/api/projects/:slug/onboarding/:itemId/toggle', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const list = ensureOnboardingSeed(meta.project.id);
    if (!list.some((i) => i.id === req.params.itemId)) {
      res.status(404).json({ error: 'Onboarding item not found.' });
      return;
    }
    const set = onboardingCompleted.get(user.id) ?? new Set<string>();
    let completed = false;
    if (set.has(req.params.itemId)) {
      set.delete(req.params.itemId);
    } else {
      set.add(req.params.itemId);
      completed = true;
    }
    onboardingCompleted.set(user.id, set);
    res.json({ itemId: req.params.itemId, completed });
  });

  // --- Phase 3: Knowledge hub (Docs, ADRs, RFCs, Changelog, Templates, Attachments) ---
  app.get('/api/projects/:slug/docs', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const owner = store.findUserById(meta.project.ownerId);
    ensureDefaultDoc(meta.project.id, meta.project.name, meta.project.shortDescription, owner?.username ?? 'owner');
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const includeArchived = req.query.archived === '1';
    const items = docs
      .filter((d) => d.projectId === meta.project.id)
      .filter((d) => includeArchived || !d.archivedAt)
      .filter((d) => !q || `${d.title} ${d.section} ${d.contentMarkdown}`.toLowerCase().includes(q));
    res.json({ docs: items });
  });

  app.post('/api/projects/:slug/docs', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!store.getUserRoleInProject(meta.project.id, user.id)) {
      res.status(403).json({ error: 'Join this project before creating documentation.' });
      return;
    }
    const parsed = createDocSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document.' });
      return;
    }
    const now = new Date().toISOString();
    const record: DocRecord = {
      id: `doc-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      section: parsed.data.section,
      title: parsed.data.title,
      slug: `${slugifyDocTitle(parsed.data.title)}-${Math.random().toString(36).slice(2, 6)}`,
      contentMarkdown: parsed.data.contentMarkdown,
      sortOrder: docs.filter((d) => d.projectId === meta.project.id).length,
      authorId: user.id,
      authorUsername: user.username,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    docs.unshift(record);
    logAudit(user, meta.project.id, 'doc.created', 'project_document', record.id);
    res.status(201).json({ doc: record });
  });

  app.patch('/api/projects/:slug/docs/:docId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!store.getUserRoleInProject(meta.project.id, user.id)) {
      res.status(403).json({ error: 'Join this project before editing documentation.' });
      return;
    }
    const doc = docs.find((d) => d.id === req.params.docId && d.projectId === meta.project.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const parsed = updateDocSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document update.' });
      return;
    }
    if (parsed.data.section !== undefined) doc.section = parsed.data.section;
    if (parsed.data.title !== undefined) doc.title = parsed.data.title;
    if (parsed.data.contentMarkdown !== undefined) doc.contentMarkdown = parsed.data.contentMarkdown;
    if (parsed.data.archived !== undefined) doc.archivedAt = parsed.data.archived ? new Date().toISOString() : null;
    doc.updatedAt = new Date().toISOString();
    logAudit(user, meta.project.id, 'doc.updated', 'project_document', doc.id);
    res.json({ doc });
  });

  app.post('/api/projects/:slug/diagrams/validate', (req, res) => {
    const source = typeof req.body?.source === 'string' ? req.body.source : '';
    res.json(validateMermaidSyntax(source));
  });

  app.get('/api/projects/:slug/adrs', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({ adrs: adrs.filter((a) => a.projectId === meta.project.id) });
  });

  app.post('/api/projects/:slug/adrs', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!store.getUserRoleInProject(meta.project.id, user.id)) {
      res.status(403).json({ error: 'Join this project before adding an ADR.' });
      return;
    }
    const parsed = createAdrSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ADR.' });
      return;
    }
    const existing = adrs.filter((a) => a.projectId === meta.project.id);
    const now = new Date().toISOString();
    const record: AdrRecord = {
      id: `adr-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      adrNumber: existing.length + 1,
      ...parsed.data,
      authorId: user.id,
      createdAt: now,
      updatedAt: now,
    };
    adrs.unshift(record);
    logAudit(user, meta.project.id, 'adr.created', 'project_adr', record.id);
    res.status(201).json({ adr: record });
  });

  app.patch('/api/projects/:slug/adrs/:adrId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!isMaintainerRole(store.getUserRoleInProject(meta.project.id, user.id))) {
      res.status(403).json({ error: 'Only maintainers can update ADR lifecycle status.' });
      return;
    }
    const adr = adrs.find((a) => a.id === req.params.adrId && a.projectId === meta.project.id);
    if (!adr) {
      res.status(404).json({ error: 'ADR not found.' });
      return;
    }
    const status = req.body?.status;
    if (!['proposed', 'accepted', 'deprecated', 'superseded'].includes(status)) {
      res.status(400).json({ error: 'Invalid ADR status.' });
      return;
    }
    adr.status = status;
    adr.updatedAt = new Date().toISOString();
    logAudit(user, meta.project.id, 'adr.status_changed', 'project_adr', adr.id);
    res.json({ adr });
  });

  app.get('/api/projects/:slug/rfcs', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({ rfcs: rfcs.filter((r) => r.projectId === meta.project.id) });
  });

  app.post('/api/projects/:slug/rfcs', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!store.getUserRoleInProject(meta.project.id, user.id)) {
      res.status(403).json({ error: 'Join this project before submitting an RFC.' });
      return;
    }
    const parsed = createRfcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid RFC.' });
      return;
    }
    const now = new Date().toISOString();
    const record: RfcRecord = {
      id: `rfc-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      ...parsed.data,
      authorId: user.id,
      createdAt: now,
      updatedAt: now,
    };
    rfcs.unshift(record);
    logAudit(user, meta.project.id, 'rfc.created', 'project_rfc', record.id);
    res.status(201).json({ rfc: record });
  });

  app.patch('/api/projects/:slug/rfcs/:rfcId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!isMaintainerRole(store.getUserRoleInProject(meta.project.id, user.id))) {
      res.status(403).json({ error: 'Only maintainers can update RFC status.' });
      return;
    }
    const rfc = rfcs.find((r) => r.id === req.params.rfcId && r.projectId === meta.project.id);
    if (!rfc) {
      res.status(404).json({ error: 'RFC not found.' });
      return;
    }
    const status = req.body?.status;
    if (!['draft', 'open', 'accepted', 'rejected', 'withdrawn'].includes(status)) {
      res.status(400).json({ error: 'Invalid RFC status.' });
      return;
    }
    rfc.status = status;
    rfc.updatedAt = new Date().toISOString();
    logAudit(user, meta.project.id, 'rfc.status_changed', 'project_rfc', rfc.id);
    res.json({ rfc });
  });

  app.get('/api/projects/:slug/changelog', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({ entries: changelog.filter((c) => c.projectId === meta.project.id) });
  });

  app.post('/api/projects/:slug/changelog', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!isMaintainerRole(store.getUserRoleInProject(meta.project.id, user.id))) {
      res.status(403).json({ error: 'Only maintainers can publish changelog entries.' });
      return;
    }
    const parsed = createChangelogSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid changelog entry.' });
      return;
    }
    const now = new Date().toISOString();
    const record: ChangelogRecord = {
      id: `chg-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      versionLabel: parsed.data.versionLabel,
      title: parsed.data.title,
      summary: parsed.data.summary,
      kind: parsed.data.kind,
      source: 'manual',
      publishedAt: parsed.data.publishedAt && /^\d{4}-\d{2}-\d{2}/.test(parsed.data.publishedAt)
        ? parsed.data.publishedAt.slice(0, 10)
        : now.slice(0, 10),
      authorId: user.id,
      createdAt: now,
    };
    changelog.unshift(record);
    res.status(201).json({ entry: record });
  });

  app.get('/api/projects/:slug/task-templates', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const custom = customTaskTemplates.get(meta.project.id) ?? [];
    res.json({ templates: [...DEFAULT_TASK_TEMPLATES, ...custom] });
  });

  app.post('/api/projects/:slug/task-templates', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!isMaintainerRole(store.getUserRoleInProject(meta.project.id, user.id))) {
      res.status(403).json({ error: 'Only maintainers can save project task templates.' });
      return;
    }
    const parsed = createTaskTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid task template.' });
      return;
    }
    const list = customTaskTemplates.get(meta.project.id) ?? [];
    const template = { id: `tpl-${crypto.randomUUID()}`, ...parsed.data };
    list.push(template);
    customTaskTemplates.set(meta.project.id, list);
    res.status(201).json({ template });
  });

  app.get('/api/projects/:slug/attachments', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({
      r2Configured: false,
      message: 'Cloudflare R2 storage is not yet bound in this environment. Attachment metadata and validation are prepared, but binary uploads are disabled.',
      attachments: attachments.filter((a) => a.projectId === meta.project.id),
    });
  });

  app.post('/api/projects/:slug/attachments/validate', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const check = validateAttachmentMeta({
      fileName: String(req.body?.fileName ?? ''),
      mimeType: String(req.body?.mimeType ?? ''),
      sizeBytes: Number(req.body?.sizeBytes ?? 0),
      projectSlug: meta.project.slug,
    });
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    res.status(501).json({
      error: 'Validation passed, but binary file uploads require a configured Cloudflare R2 bucket binding.',
      status: 'r2_unconfigured',
      preparedObjectKey: check.objectKey,
    });
  });

  // --- Phase 4: GitHub OAuth start/callback, repo linking, import preview, webhook HMAC ---
  interface PendingGithubOAuth {
    userId: string;
    verifier: string;
    redirectUri: string;
    expiresAt: number;
  }
  interface LinkedGithubAccount {
    userId: string;
    githubId: number;
    login: string;
    name: string | null;
    avatarUrl: string | null;
    profileUrl: string;
    linkedAt: string;
  }
  const MAX_PENDING_OAUTH = 1000;
  const pendingGithubOAuth = new Map<string, PendingGithubOAuth>();
  const linkedGithubAccounts = new Map<string, LinkedGithubAccount>();

  function getExternalOrigin(req: express.Request): string {
    const fwdProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = fwdProto === 'https' || fwdProto === 'http' ? fwdProto : req.protocol;
    const reqHost = req.get('host') || 'localhost:3000';
    const fwdHost = req.header('x-forwarded-host')?.split(',')[0]?.trim();
    const validHostRe = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;
    const trustedHosts = new Set<string>([reqHost.toLowerCase()]);
    for (const raw of (process.env.ALLOWED_ORIGINS ?? '').split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        trustedHosts.add(new URL(trimmed).host.toLowerCase());
      } catch {
        // Ignore malformed ALLOWED_ORIGINS entry
      }
    }
    if (process.env.APP_PUBLIC_URL?.trim()) {
      try {
        trustedHosts.add(new URL(process.env.APP_PUBLIC_URL.trim()).host.toLowerCase());
      } catch {
        // Ignore malformed APP_PUBLIC_URL entry
      }
    }
    const chosenHost =
      fwdHost && validHostRe.test(fwdHost) && trustedHosts.has(fwdHost.toLowerCase())
        ? fwdHost
        : validHostRe.test(reqHost)
          ? reqHost
          : 'localhost:3000';
    return `${proto}://${chosenHost}`;
  }

  function prunePendingOAuth(): void {
    const now = Date.now();
    for (const [k, v] of pendingGithubOAuth.entries()) {
      if (v.expiresAt <= now) pendingGithubOAuth.delete(k);
    }
    while (pendingGithubOAuth.size >= MAX_PENDING_OAUTH) {
      const oldestKey = pendingGithubOAuth.keys().next().value;
      if (oldestKey === undefined) break;
      pendingGithubOAuth.delete(oldestKey);
    }
  }

  app.get('/api/github/oauth/start', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      res.status(501).json({
        configured: false,
        status: 'unconfigured',
        error: 'GitHub OAuth is not configured on this server. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in environment secrets.',
      });
      return;
    }
    prunePendingOAuth();
    const state = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = await generatePkceChallenge(verifier);
    const stateHash = await sha256Hex(state);
    const redirectUri = `${getExternalOrigin(req)}/api/github/callback`;
    pendingGithubOAuth.set(stateHash, {
      userId: user.id,
      verifier,
      redirectUri,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    const authorizationUrl = buildGithubOAuthUrl({
      clientId,
      redirectUri,
      state,
      codeChallenge: challenge,
    });
    res.json({ configured: true, authorizationUrl, stateHash, redirectUri });
  });

  app.get('/api/github/callback', async (req, res) => {
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const ghError = typeof req.query.error === 'string' ? req.query.error.trim() : '';

    if (ghError) {
      res.redirect(302, `/settings?github=error&reason=${encodeURIComponent(ghError)}`);
      return;
    }
    if (!clientId || !clientSecret) {
      res.status(501).json({ error: 'GitHub OAuth credentials are not configured on this server.' });
      return;
    }
    if (!code || !state) {
      res.redirect(302, '/settings?github=error&reason=missing_code_or_state');
      return;
    }

    prunePendingOAuth();
    const stateHash = await sha256Hex(state);
    const pending = pendingGithubOAuth.get(stateHash);
    pendingGithubOAuth.delete(stateHash);
    if (!pending || pending.expiresAt <= Date.now()) {
      res.redirect(302, '/settings?github=error&reason=invalid_or_expired_state');
      return;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'Draftwork-OAuth-Server',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: pending.redirectUri,
          code_verifier: pending.verifier,
        }),
        signal: controller.signal,
      });
      const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string };
      if (!tokenRes.ok || !tokenData.access_token) {
        res.redirect(302, `/settings?github=error&reason=${encodeURIComponent(tokenData.error ?? 'token_exchange_failed')}`);
        return;
      }

      const profileRes = await fetch('https://api.github.com/user', {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': 'Draftwork-OAuth-Server',
        },
        signal: controller.signal,
      });
      if (!profileRes.ok) {
        res.redirect(302, '/settings?github=error&reason=profile_fetch_failed');
        return;
      }
      const profile = (await profileRes.json()) as {
        id?: number;
        login?: string;
        name?: string | null;
        avatar_url?: string | null;
        html_url?: string;
      };
      if (typeof profile.id !== 'number' || typeof profile.login !== 'string') {
        res.redirect(302, '/settings?github=error&reason=invalid_profile_payload');
        return;
      }

      const record: LinkedGithubAccount = {
        userId: pending.userId,
        githubId: profile.id,
        login: profile.login,
        name: profile.name ?? null,
        avatarUrl: profile.avatar_url ?? null,
        profileUrl: profile.html_url ?? `https://github.com/${encodeURIComponent(profile.login)}`,
        linkedAt: new Date().toISOString(),
      };
      linkedGithubAccounts.set(pending.userId, record);
      const actor = store.findUserById(pending.userId);
      logAudit(actor ? store.toPublicUser(actor) : null, null, 'github.oauth_linked', 'github_account', record.login);
      res.redirect(302, '/settings?github=connected');
    } catch {
      res.redirect(302, '/settings?github=error&reason=network_error');
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.get('/api/github/connection', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      configured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
      account: linkedGithubAccounts.get(user.id) ?? null,
    });
  });

  app.delete('/api/github/connection', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const removed = linkedGithubAccounts.delete(user.id);
    if (removed) {
      logAudit(user, null, 'github.oauth_unlinked', 'github_account', user.id);
    }
    res.json({ ok: true, unlinked: removed });
  });

  app.get('/api/projects/:slug/github/link', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const linked = githubRepos.get(meta.project.id) ?? null;
    const configured = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    res.json({
      configured,
      linkedRepo: linked,
      syncAvailable: Boolean(process.env.GITHUB_TOKEN || configured),
      ciStatus: 'unavailable',
      ciMessage: configured
        ? 'GitHub OAuth callback exchange is active. Repository link metadata can be previewed live.'
        : 'GitHub OAuth credentials are not configured. Repository URLs are stored locally without fabricated PR, star, or CI metrics.',
    });
  });

  app.post('/api/projects/:slug/github/link', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!isMaintainerRole(store.getUserRoleInProject(meta.project.id, user.id))) {
      res.status(403).json({ error: 'Only project owners and maintainers can link repositories.' });
      return;
    }
    const parsed = linkRepoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid GitHub repository URL.' });
      return;
    }
    const repo = parseGithubRepoUrl(parsed.data.repoUrl);
    if (!repo) {
      res.status(400).json({ error: 'Enter a valid https://github.com/owner/repository URL.' });
      return;
    }
    const record: GithubRepoLink = {
      projectId: meta.project.id,
      owner: repo.owner,
      repo: repo.repo,
      repoUrl: repo.canonicalUrl,
      syncStatus: process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET ? 'linked' : 'unconfigured',
      linkedAt: new Date().toISOString(),
    };
    githubRepos.set(meta.project.id, record);
    logAudit(user, meta.project.id, 'github.repo_linked', 'github_repository', `${repo.owner}/${repo.repo}`);
    res.status(201).json({
      linkedRepo: record,
      note: 'Repository link saved. Incoming webhook deliveries will be verified once configured.',
    });
  });

  app.post('/api/github/import-preview', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const repo = parseGithubRepoUrl(String(req.body?.repoUrl ?? ''));
    if (!repo) {
      res.status(400).json({ error: 'Enter a valid https://github.com/owner/repository URL.' });
      return;
    }
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Draftwork-ImportPreview',
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);
    try {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;
      const ghRes = await fetch(apiUrl, { headers, signal: controller.signal });
      if (ghRes.ok) {
        const data = (await ghRes.json()) as {
          name?: string;
          description?: string | null;
          topics?: string[];
          language?: string | null;
          default_branch?: string;
          pushed_at?: string;
          stargazers_count?: number;
          license?: { spdx_id?: string | null; name?: string | null } | null;
          private?: boolean;
        };
        res.json({
          repo,
          liveFetchAvailable: true,
          fetched: true,
          suggestedName: data.name ?? repo.repo.replace(/[-_]+/g, ' '),
          description: data.description ?? null,
          topics: Array.isArray(data.topics) ? data.topics : [],
          language: data.language ?? null,
          license: data.license?.spdx_id ?? data.license?.name ?? null,
          defaultBranch: data.default_branch ?? null,
          pushedAt: data.pushed_at ?? null,
          stargazersCount: typeof data.stargazers_count === 'number' ? data.stargazers_count : null,
          isPrivate: Boolean(data.private),
          message: 'Live repository metadata fetched from GitHub API.',
        });
        return;
      }
      res.json({
        repo,
        liveFetchAvailable: Boolean(process.env.GITHUB_TOKEN),
        fetched: false,
        suggestedName: repo.repo.replace(/[-_]+/g, ' '),
        message:
          ghRes.status === 404
            ? 'Repository not found publicly on GitHub. Check the URL or configure GITHUB_TOKEN for private repo access.'
            : ghRes.status === 403 || ghRes.status === 429
              ? 'GitHub API rate limit reached. Preview parsed from repository URL only.'
              : `GitHub API returned HTTP ${ghRes.status}. Preview parsed from repository URL only.`,
      });
    } catch {
      res.json({
        repo,
        liveFetchAvailable: Boolean(process.env.GITHUB_TOKEN),
        fetched: false,
        suggestedName: repo.repo.replace(/[-_]+/g, ' '),
        message: 'Could not reach GitHub API right now. Preview parsed from repository URL only.',
      });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.post('/api/webhooks/github', async (req, res) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
      res.status(501).json({
        error: 'GITHUB_WEBHOOK_SECRET is not configured. Webhook ingestion is disabled.',
        status: 'unconfigured',
      });
      return;
    }
    const deliveryId = req.header('x-github-delivery') ?? '';
    const eventType = req.header('x-github-event') ?? 'unknown';
    const sigHeader = req.header('x-hub-signature-256');
    const rawBody =
      typeof (req as express.Request & { rawBody?: string }).rawBody === 'string'
        ? (req as express.Request & { rawBody: string }).rawBody
        : JSON.stringify(req.body ?? {});
    const valid = await verifyGithubWebhookSignature(secret, rawBody, sigHeader);
    if (!valid) {
      webhookHistory.unshift({
        deliveryId: deliveryId || 'untracked',
        eventType,
        signatureValid: false,
        status: 'rejected_invalid_signature',
        receivedAt: new Date().toISOString(),
      });
      if (webhookHistory.length > 100) webhookHistory.pop();
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }
    if (deliveryId && webhookDeliveries.has(deliveryId)) {
      res.json({ ok: true, deduplicated: true });
      return;
    }
    if (deliveryId) {
      if (webhookDeliveries.size >= 5000) {
        const oldest = webhookDeliveries.values().next().value;
        if (oldest !== undefined) webhookDeliveries.delete(oldest);
      }
      webhookDeliveries.add(deliveryId);
    }
    webhookHistory.unshift({
      deliveryId: deliveryId || 'untracked',
      eventType,
      signatureValid: true,
      status: 'accepted',
      receivedAt: new Date().toISOString(),
    });
    if (webhookHistory.length > 100) webhookHistory.pop();
    logAudit(null, null, 'github.webhook_received', 'webhook', deliveryId || eventType);
    res.status(202).json({ ok: true, accepted: true, deliveryId: deliveryId || null, eventType });
  });

  app.get('/api/admin/webhooks/history', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'moderator' && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator or moderator access is required.' });
      return;
    }
    res.json({ deliveries: webhookHistory });
  });

  // --- Phase 5: Moderation Dashboard, Audit Logs, Privacy/Export ---
  // (Email verification & password reset routes live in server/emailRoutes.ts)

  app.get('/api/admin/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'moderator' && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    res.json({ reports: store.listModerationReports() });
  });

  app.patch('/api/admin/reports/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'moderator' && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    const parsed = updateReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid report status.' });
      return;
    }
    const updated = store.updateModerationReportStatus(req.params.id, parsed.data.status);
    if (!updated) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    logAudit(user, null, 'report.updated', 'report', updated.id);
    res.json({ report: updated });
  });

  app.get('/api/admin/audit-logs', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'moderator' && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator or moderator access is required to view audit logs.' });
      return;
    }
    res.json({ logs: auditLogs.slice(0, 100) });
  });

  app.get('/api/users/me/export', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const data = store.buildSafeUserExport(user.id);
    if (!data) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({
      ...data,
      coordination: coordPrefs.get(user.id) ?? DEFAULT_COORDINATION,
      notificationPreferences: notifPrefs.get(user.id) ?? DEFAULT_NOTIFICATION_PREFERENCES,
    });
  });

  // --- Phase 6: Notification preferences, coordination/privacy prefs, async team updates ---
  app.get('/api/notifications/preferences', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ preferences: notifPrefs.get(user.id) ?? DEFAULT_NOTIFICATION_PREFERENCES });
  });

  app.patch('/api/notifications/preferences', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const current = notifPrefs.get(user.id) ?? DEFAULT_NOTIFICATION_PREFERENCES;
    const next = normalizeNotificationPreferences({
      ...current,
      invitations: typeof req.body?.invitations === 'boolean' ? req.body.invitations : current.invitations,
      taskAssignments: typeof req.body?.taskAssignments === 'boolean' ? req.body.taskAssignments : current.taskAssignments,
      discussionReplies: typeof req.body?.discussionReplies === 'boolean' ? req.body.discussionReplies : current.discussionReplies,
      mentions: typeof req.body?.mentions === 'boolean' ? req.body.mentions : current.mentions,
      contributionReviews: typeof req.body?.contributionReviews === 'boolean' ? req.body.contributionReviews : current.contributionReviews,
      teamUpdates: typeof req.body?.teamUpdates === 'boolean' ? req.body.teamUpdates : current.teamUpdates,
      emailDigest: typeof req.body?.emailDigest === 'boolean' ? req.body.emailDigest : current.emailDigest,
      securityAlerts: true,
    });
    notifPrefs.set(user.id, next);
    logAudit(user, null, 'notifications.updated', 'user', user.id);
    res.json({ preferences: next });
  });

  app.get('/api/users/me/coordination', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ preferences: coordPrefs.get(user.id) ?? DEFAULT_COORDINATION });
  });

  app.patch('/api/users/me/coordination', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const current = coordPrefs.get(user.id) ?? DEFAULT_COORDINATION;
    const next: CoordinationPrefs = {
      timezone: typeof req.body?.timezone === 'string' && req.body.timezone.trim() ? req.body.timezone.trim().slice(0, 64) : current.timezone,
      preferredHours: typeof req.body?.preferredHours === 'string' ? req.body.preferredHours.trim().slice(0, 80) : current.preferredHours,
      remoteCollaboration: typeof req.body?.remoteCollaboration === 'boolean' ? req.body.remoteCollaboration : current.remoteCollaboration,
      openToMentorship: typeof req.body?.openToMentorship === 'boolean' ? req.body.openToMentorship : current.openToMentorship,
      profileVisibility: req.body?.profileVisibility === 'members_only' ? 'members_only' : 'public',
      showContributionBreakdown: typeof req.body?.showContributionBreakdown === 'boolean' ? req.body.showContributionBreakdown : current.showContributionBreakdown,
      showContactLinks: typeof req.body?.showContactLinks === 'boolean' ? req.body.showContactLinks : current.showContactLinks,
      updatedAt: new Date().toISOString(),
    };
    coordPrefs.set(user.id, next);
    logAudit(user, null, 'privacy.updated', 'user', user.id);
    res.json({ preferences: next });
  });

  app.get('/api/projects/:slug/updates', (req, res) => {
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({ updates: asyncUpdates.filter((u) => u.projectId === meta.project.id) });
  });

  app.post('/api/projects/:slug/updates', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const meta = store.getProjectMetaBySlug(req.params.slug);
    if (!meta) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!store.getUserRoleInProject(meta.project.id, user.id)) {
      res.status(403).json({ error: 'Join this project before posting async team updates.' });
      return;
    }
    const parsed = asyncUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update.' });
      return;
    }
    if (!parsed.data.completedSummary && !parsed.data.workingOnSummary && !parsed.data.blockedSummary) {
      res.status(400).json({ error: 'Include at least one summary line (completed, working on, or blocked).' });
      return;
    }
    const record: AsyncUpdateRecord = {
      id: `upd-${crypto.randomUUID()}`,
      projectId: meta.project.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      ...parsed.data,
      createdAt: new Date().toISOString(),
    };
    asyncUpdates.unshift(record);
    res.status(201).json({ update: record });
  });

  return { logAudit };
}
