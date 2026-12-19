import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { PreviewStore } from './server/store.ts';
import { canApproveContribution, canEditTask, canManageMembers } from './src/lib/permissions.ts';
import {
  createCommentSchema,
  createCommunityPostSchema,
  createContributionSchema,
  createDiscussionSchema,
  createProjectSchema,
  createTaskSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
  updateTaskStatusSchema,
} from './src/lib/validation.ts';
import type { IntegrationStatus } from './src/types/domain.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

const store = new PreviewStore();

function extractBearerToken(req: express.Request): string | undefined {
  const header = req.header('authorization');
  if (!header) return undefined;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

function getIntegrationStatus(): IntegrationStatus {
  return {
    runtime: 'preview-express',
    database: 'In-memory relational preview store (Cloudflare D1 migration ready)',
    githubOAuthConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    turnstileConfigured: Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY),
    emailDeliveryConfigured: Boolean(process.env.RESEND_API_KEY),
    r2Configured: false,
    realtimeDurableObjects: 'planned',
  };
}

function requireAuth(
  req: express.Request,
  res: express.Response,
): ReturnType<PreviewStore['resolveSession']> {
  const user = store.resolveSession(extractBearerToken(req));
  if (!user) {
    res.status(401).json({ error: 'Sign in required for this action.' });
    return null;
  }
  return user;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health and integration readiness
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', integrations: getIntegrationStatus() });
  });

  app.get('/api/config/integrations', (_req, res) => {
    res.json(getIntegrationStatus());
  });

  // Authentication
  app.post('/api/auth/register', (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration data.' });
      return;
    }
    const result = store.registerUser(parsed.data);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials.' });
      return;
    }
    const result = store.authenticateUser(parsed.data.email, parsed.data.password);
    if (!result) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }
    res.json(result);
  });

  app.post('/api/auth/logout', (req, res) => {
    store.revokeSession(extractBearerToken(req));
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = store.resolveSession(extractBearerToken(req));
    if (!user) {
      res.json({ user: null });
      return;
    }
    res.json({ user: store.toPublicUser(user) });
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Enter a valid email.' });
      return;
    }
    const emailConfigured = Boolean(process.env.RESEND_API_KEY);
    res.json({
      accepted: true,
      emailDeliveryConfigured: emailConfigured,
      message: emailConfigured
        ? 'If an account exists for that address, a reset link has been queued.'
        : 'Password reset flow validated. Transactional email delivery is not configured in this preview environment.',
    });
  });

  // Search
  app.get('/api/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const viewer = store.resolveSession(extractBearerToken(req));
    res.json(store.search(q, viewer?.id ?? null));
  });

  // Projects
  app.get('/api/projects', (req, res) => {
    const viewer = store.resolveSession(extractBearerToken(req));
    res.json({ projects: store.listProjects(viewer?.id ?? null, false) });
  });

  app.post('/api/projects', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid project payload.' });
      return;
    }
    const created = store.createProject(user.id, parsed.data);
    res.status(201).json({ project: created });
  });

  app.get('/api/projects/:slug', (req, res) => {
    const viewer = store.resolveSession(extractBearerToken(req));
    const detail = store.getProjectDetail(req.params.slug, viewer?.id ?? null);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({ project: detail });
  });

  app.post('/api/projects/:slug/bookmark', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const bookmarked = store.toggleBookmark(user.id, project.id);
    res.json({ bookmarked });
  });

  app.post('/api/projects/:slug/join', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const result = store.requestToJoin(project.id, user.id);
    if ('error' in result) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.patch('/api/projects/:slug/contributors/:memberUserId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const actorMembership = store.getMembership(project.id, user.id);
    if (!canManageMembers(actorMembership, user.platformRole)) {
      res.status(403).json({ error: 'Only project owners or maintainers can update membership.' });
      return;
    }
    const nextStatus = req.body?.status;
    if (nextStatus !== 'active' && nextStatus !== 'declined') {
      res.status(400).json({ error: 'Status must be active or declined.' });
      return;
    }
    const updated = store.updateMemberStatus(project.id, req.params.memberUserId, nextStatus, user.id);
    if (!updated) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    res.json({ member: updated });
  });

  // Tasks
  app.post('/api/projects/:slug/tasks', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!membership || membership.membershipStatus !== 'active') {
      res.status(403).json({ error: 'Join the project team to create tasks.' });
      return;
    }
    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid task.' });
      return;
    }
    const task = store.createTask(project.id, user.id, parsed.data);
    res.status(201).json({ task });
  });

  app.patch('/api/projects/:slug/tasks/:taskId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const detail = store.getProjectDetail(project.slug, user.id);
    const existingTask = detail?.tasks.find((t) => t.id === req.params.taskId);
    if (!existingTask) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canEditTask(membership, user.id, existingTask.assignedUserId, user.platformRole)) {
      res.status(403).json({ error: 'Only maintainers or the assigned contributor can update this task.' });
      return;
    }
    const parsed = updateTaskStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid status update.' });
      return;
    }
    const updated = store.updateTask(project.id, req.params.taskId, user.id, parsed.data);
    res.json({ task: updated });
  });

  // Discussions
  app.post('/api/projects/:slug/discussions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const parsed = createDiscussionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid discussion.' });
      return;
    }
    const discussion = store.createDiscussion(project.id, user.id, parsed.data);
    res.status(201).json({ discussion });
  });

  app.post('/api/projects/:slug/discussions/:discussionId/comments', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const parsed = createCommentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid comment.' });
      return;
    }
    const comment = store.addDiscussionComment(project.id, req.params.discussionId, user.id, parsed.data.content);
    if (!comment) {
      res.status(404).json({ error: 'Discussion not found.' });
      return;
    }
    res.status(201).json({ comment });
  });

  // Contributions
  app.post('/api/projects/:slug/contributions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const parsed = createContributionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid contribution record.' });
      return;
    }
    const contribution = store.submitContribution(project.id, user.id, parsed.data);
    res.status(201).json({ contribution });
  });

  app.post('/api/contributions/:id/approve', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const slug = typeof req.body?.projectSlug === 'string' ? req.body.projectSlug : '';
    const detail = slug ? store.getProjectDetail(slug, user.id) : null;
    const target = detail?.contributions.find((c) => c.id === req.params.id);
    if (!detail || !target) {
      res.status(404).json({ error: 'Contribution record not found.' });
      return;
    }
    if (!canApproveContribution(detail.viewerMembership, user.id, target.userId, user.platformRole)) {
      res.status(403).json({ error: 'Only a different project maintainer can approve this contribution.' });
      return;
    }
    const approved = store.approveContribution(target.id, user.id);
    res.json({ contribution: approved });
  });

  // Community
  app.get('/api/community', (req, res) => {
    const viewer = store.resolveSession(extractBearerToken(req));
    res.json({ posts: store.listCommunityPosts(viewer?.id ?? null) });
  });

  app.post('/api/community', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = createCommunityPostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid post.' });
      return;
    }
    const post = store.createCommunityPost(user.id, parsed.data);
    res.status(201).json({ post });
  });

  app.post('/api/community/:id/react', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const post = store.toggleCommunityReaction(req.params.id, user.id);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    res.json({ post });
  });

  app.post('/api/community/:id/comments', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = createCommentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reply.' });
      return;
    }
    const post = store.addCommunityComment(req.params.id, user.id, parsed.data.content);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    res.json({ post });
  });

  // Users, Dashboard, Notifications
  app.get('/api/users/:username', (req, res) => {
    const profile = store.getUserProfileData(req.params.username);
    if (!profile) {
      res.status(404).json({ error: 'Developer profile not found.' });
      return;
    }
    res.json(profile);
  });

  app.patch('/api/users/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile update.' });
      return;
    }
    const updated = store.updateUserProfile(user.id, parsed.data);
    res.json({ user: updated });
  });

  app.get('/api/dashboard', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json(store.getDashboardData(user.id));
  });

  app.get('/api/notifications', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ notifications: store.listNotifications(user.id) });
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    store.markNotificationRead(user.id, req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    store.markAllNotificationsRead(user.id);
    res.json({ ok: true });
  });

  // GitHub integration honest setup endpoint
  app.get('/api/github/status', (_req, res) => {
    const configured = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    res.json({
      configured,
      message: configured
        ? 'GitHub OAuth credentials detected.'
        : 'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in server environment secrets to link repositories.',
    });
  });

  // Vite dev middleware or static dist serve
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Draftwork preview server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
