import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import crypto from 'node:crypto';
import { PreviewStore } from './server/store.ts';
import { registerEmailRoutes } from './server/emailRoutes.ts';
import { resolveEmailConfig } from './src/lib/email.ts';
import { registerPhase26Routes } from './server/phase26Store.ts';
import { registerV3Routes, type V3Handle } from './server/v3Store.ts';
import { registerV4Routes } from './server/v4Store.ts';
import { registerNetworkRoutes } from './server/networkStore.ts';
import { registerV6Routes } from './server/v6Store.ts';
import { registerV7GamingRoutes } from './server/v7GamingStore.ts';
import { registerV8NysorLobbyRoutes } from './server/v8NysorLobbyStore.ts';
import { registerAcademyRoutes } from './server/academyStore.ts';
import {
  canApproveContribution,
  canArchiveProject,
  canDeleteTask,
  canEditContent,
  canEditProject,
  canEditTask,
  canManageMembers,
  canManageMilestones,
  canRemoveMember,
} from './src/lib/permissions.ts';
import {
  changePasswordSchema,
  createCommentSchema,
  createCommunityPostSchema,
  createContributionSchema,
  createDiscussionSchema,
  createMilestoneSchema,
  createProjectSchema,
  createReportSchema,
  createTaskSchema,
  deactivateAccountSchema,
  forgotPasswordSchema,
  joinRequestSchema,
  loginSchema,
  registerSchema,
  reviewContributionSchema,
  updateCommunityPostSchema,
  updateDiscussionSchema,
  updateMemberSchema,
  updateMilestoneSchema,
  updateProfileSchema,
  updateProjectSchema,
  updateTaskStatusSchema,
} from './src/lib/validation.ts';
import type { IntegrationStatus } from './src/types/domain.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

const store = new PreviewStore();

const SESSION_COOKIE_NAME = 'draftwork_session';
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function parseSessionCookie(req: express.Request): string | undefined {
  const raw = req.header('cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const value = part.slice(idx + 1).trim();
      if (!value) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function extractSessionInfo(req: express.Request): { token: string | undefined; source: 'bearer' | 'cookie' | 'none' } {
  const header = req.header('authorization');
  if (header) {
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) {
      return { token: match[1].trim(), source: 'bearer' };
    }
  }
  const cookieToken = parseSessionCookie(req);
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: undefined, source: 'none' };
}

function extractBearerToken(req: express.Request): string | undefined {
  return extractSessionInfo(req).token;
}

function isHttpsRequest(req: express.Request): boolean {
  const proto = (req.header('x-forwarded-proto') ?? req.protocol ?? '').toLowerCase();
  return proto.split(',')[0].trim() === 'https' || isProduction;
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function getIntegrationStatus(): IntegrationStatus {
  const email = resolveEmailConfig(process.env);
  return {
    runtime: 'preview-express',
    database: 'In-memory relational preview store (Cloudflare D1 migration ready)',
    githubOAuthConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    turnstileConfigured: Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY),
    emailDeliveryConfigured: email.configured,
    emailProvider: email.provider,
    r2Configured: false,
    realtimeDurableObjects: 'planned',
  };
}

function requireAuth(
  req: express.Request,
  res: express.Response,
): ReturnType<PreviewStore['resolveSession']> {
  const session = extractSessionInfo(req);
  const user = store.resolveSession(session.token);
  if (!user) {
    res.status(401).json({ error: 'Sign in required for this action.' });
    return null;
  }
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (isMutating && session.source === 'cookie') {
    const requestedWith = req.header('x-requested-with');
    if (requestedWith !== 'Draftwork') {
      res.status(403).json({ error: 'Missing required CSRF protection header.' });
      return null;
    }
  }
  return user;
}

function parseTrustProxySetting(raw: string | undefined): boolean | number | string {
  const value = (raw ?? '').trim();
  if (!value || value.toLowerCase() === 'false') return false;
  if (value.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

function getExpressExactOriginAllowlist(): Set<string> {
  const envAllowlist = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => {
      if (!o || o === '*') return false;
      try {
        const parsed = new URL(o);
        return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === o;
      } catch {
        return false;
      }
    });
  let appPublicOrigin: string | null = null;
  const rawPublicUrl = process.env.APP_PUBLIC_URL?.trim();
  if (rawPublicUrl) {
    try {
      const parsed = new URL(rawPublicUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        appPublicOrigin = parsed.origin;
      }
    } catch {
      appPublicOrigin = null;
    }
  }
  return new Set([
    'https://draftwork-ewr.pages.dev',
    'https://ais-dev-xj5fzdnxamwbwgio43hwk2-517540584784.asia-southeast1.run.app',
    'https://ais-pre-xj5fzdnxamwbwgio43hwk2-517540584784.asia-southeast1.run.app',
    'https://ais-dev-6mnkh25gfnd3bicoqw5q7y-796166021164.asia-southeast1.run.app',
    'https://ais-pre-6mnkh25gfnd3bicoqw5q7y-796166021164.asia-southeast1.run.app',
    ...(appPublicOrigin ? [appPublicOrigin] : []),
    ...envAllowlist,
  ]);
}

function isOriginAllowedForExpress(
  origin: string,
  hostHeader: string,
  prod: boolean,
): boolean {
  if (!origin || origin === 'null') return false;
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  if (parsedOrigin.origin !== origin) return false;
  if (parsedOrigin.protocol !== 'https:' && parsedOrigin.protocol !== 'http:') return false;

  const normalizedHost = hostHeader.trim().toLowerCase();
  const originHost = parsedOrigin.host.toLowerCase();
  const originHostname = parsedOrigin.hostname.toLowerCase();

  if (normalizedHost && originHost === normalizedHost) {
    return true;
  }
  if (!prod && (originHostname === 'localhost' || originHostname === '127.0.0.1')) {
    return true;
  }
  return getExpressExactOriginAllowlist().has(parsedOrigin.origin);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', parseTrustProxySetting(process.env.TRUST_PROXY));
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  let v3Handle: V3Handle | null = null;

  app.use((req, res, next) => {
    const incomingId = req.header('x-request-id');
    const requestId =
      incomingId && /^[a-zA-Z0-9._-]{1,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const isProtectedApiMutation =
      isMutating && req.path.startsWith('/api/') && req.path !== '/api/webhooks/github';

    if (isProtectedApiMutation) {
      const origin = req.header('origin');
      const session = extractSessionInfo(req);

      // When Origin is present, strictly validate it (scheme, host, port; reject 'null'/spoofed/dev-only loopback in prod)
      if (origin !== undefined) {
        if (!isOriginAllowedForExpress(origin, req.header('host') ?? '', isProduction)) {
          res.status(403).json({ error: 'Cross-origin request rejected.' });
          return;
        }
      }

      // Cookie-authenticated mutating API requests MUST supply BOTH a valid Origin AND X-Requested-With: Draftwork.
      // X-Requested-With never substitutes for a missing Origin header.
      if (session.source === 'cookie') {
        if (!origin) {
          res.status(403).json({ error: 'Missing Origin header for cookie-authenticated mutation.' });
          return;
        }
        if (req.header('x-requested-with') !== 'Draftwork') {
          res.status(403).json({ error: 'Missing required CSRF protection header.' });
          return;
        }
      }
    }
    next();
  });

  // Health and integration readiness
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', integrations: getIntegrationStatus() });
  });

  app.get('/api/config/integrations', (_req, res) => {
    res.json(getIntegrationStatus());
  });

  // Authentication & account security
  app.post('/api/auth/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration data.' });
      return;
    }
    const result = await store.registerUser(parsed.data);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const cookieOnly = req.header('x-draftwork-cookie-only') === '1';
    if ('token' in result && typeof result.token === 'string') {
      setSessionCookie(req, res, result.token);
      if (cookieOnly) {
        res.status(201).json({ user: result.user });
        return;
      }
    }
    res.status(201).json(result);
  });

  app.post('/api/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials.' });
      return;
    }
    const result = await store.authenticateUser(parsed.data.email, parsed.data.password);
    if (!result) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }
    const cookieOnly = req.header('x-draftwork-cookie-only') === '1';
    if ('token' in result && typeof result.token === 'string') {
      setSessionCookie(req, res, result.token);
      if (cookieOnly) {
        res.json({ user: result.user });
        return;
      }
    }
    res.json(result);
  });

  app.post('/api/auth/logout', (req, res) => {
    store.revokeSession(extractBearerToken(req));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout-all', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    store.revokeAllSessions(user.id);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid password change request.' });
      return;
    }
    const result = await store.changePassword(
      user.id,
      parsed.data.currentPassword,
      parsed.data.newPassword,
      extractBearerToken(req),
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/auth/deactivate', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = deactivateAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Type DEACTIVATE and enter your password.' });
      return;
    }
    const result = await store.deactivateAccount(user.id, parsed.data.password);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    clearSessionCookie(req, res);
    res.json(result);
  });

  app.get('/api/auth/me', (req, res) => {
    const session = extractSessionInfo(req);
    const user = store.resolveSession(session.token);
    if (!user) {
      if (session.source === 'cookie') {
        clearSessionCookie(req, res);
      }
      res.json({ user: null });
      return;
    }
    res.json({ user: store.toPublicUser(user) });
  });

  registerEmailRoutes(app, store, requireAuth);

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

  app.patch('/api/projects/:slug', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canEditProject(membership, user.platformRole)) {
      res.status(403).json({ error: 'Only project owners or maintainers can edit project settings.' });
      return;
    }
    const parsed = updateProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid project update.' });
      return;
    }
    const updated = store.updateProject(project.id, user.id, parsed.data);
    res.json({ project: updated });
  });

  app.post('/api/projects/:slug/archive', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!canArchiveProject(project.ownerId, user.id, user.platformRole)) {
      res.status(403).json({ error: 'Only the project owner can archive or restore this project.' });
      return;
    }
    const archive = typeof req.body?.archived === 'boolean' ? req.body.archived : true;
    const updated = store.toggleArchiveProject(project.id, user.id, archive);
    res.json({ project: updated });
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
    const parsed = joinRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid join request.' });
      return;
    }
    const result = store.requestToJoin(project.id, user.id, parsed.data);
    if ('error' in result) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.delete('/api/projects/:slug/join', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const removed = store.withdrawJoinRequest(project.id, user.id);
    if (!removed) {
      res.status(404).json({ error: 'No pending join request found.' });
      return;
    }
    res.json({ ok: true });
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
    const parsed = updateMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid member update.' });
      return;
    }
    const updated = store.updateMember(project.id, req.params.memberUserId, parsed.data, user.id);
    if (!updated) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if ('error' in updated) {
      res.status(updated.status).json({ error: updated.error });
      return;
    }
    res.json({ member: updated });
  });

  app.delete('/api/projects/:slug/contributors/:memberUserId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const targetMember = store.getMembership(project.id, req.params.memberUserId);
    if (!targetMember) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    const actorMembership = store.getMembership(project.id, user.id);
    if (!canRemoveMember(actorMembership, targetMember.role, user.platformRole)) {
      res.status(403).json({ error: 'Only maintainers can remove non-owner members.' });
      return;
    }
    const result = store.removeMember(project.id, req.params.memberUserId, user.id);
    if (typeof result === 'object' && 'error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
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
    if (task && 'error' in task) {
      res.status(task.status).json({ error: task.error });
      return;
    }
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
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid task update.' });
      return;
    }
    const updated = store.updateTask(project.id, req.params.taskId, user.id, parsed.data);
    if (updated && 'error' in updated) {
      res.status(updated.status).json({ error: updated.error });
      return;
    }
    res.json({ task: updated });
  });

  app.delete('/api/projects/:slug/tasks/:taskId', (req, res) => {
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
    if (!canDeleteTask(membership, user.id, existingTask.creatorId, user.platformRole)) {
      res.status(403).json({ error: 'Only maintainers or the task creator can delete this task.' });
      return;
    }
    store.deleteTask(project.id, req.params.taskId, user.id);
    res.json({ ok: true });
  });

  app.post('/api/projects/:slug/tasks/:taskId/comments', (req, res) => {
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
    const comment = store.addTaskComment(project.id, req.params.taskId, user.id, parsed.data.content);
    if (!comment) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.status(201).json({ comment });
  });

  // Milestones
  app.post('/api/projects/:slug/milestones', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canManageMilestones(membership, user.platformRole)) {
      res.status(403).json({ error: 'Only maintainers can create milestones.' });
      return;
    }
    const parsed = createMilestoneSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid milestone.' });
      return;
    }
    const milestone = store.createMilestone(project.id, user.id, parsed.data);
    res.status(201).json({ milestone });
  });

  app.patch('/api/projects/:slug/milestones/:milestoneId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canManageMilestones(membership, user.platformRole)) {
      res.status(403).json({ error: 'Only maintainers can update milestones.' });
      return;
    }
    const parsed = updateMilestoneSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid milestone update.' });
      return;
    }
    const milestone = store.updateMilestone(project.id, req.params.milestoneId, user.id, parsed.data);
    if (!milestone) {
      res.status(404).json({ error: 'Milestone not found.' });
      return;
    }
    res.json({ milestone });
  });

  app.delete('/api/projects/:slug/milestones/:milestoneId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canManageMilestones(membership, user.platformRole)) {
      res.status(403).json({ error: 'Only maintainers can delete milestones.' });
      return;
    }
    const ok = store.deleteMilestone(project.id, req.params.milestoneId, user.id);
    if (!ok) {
      res.status(404).json({ error: 'Milestone not found.' });
      return;
    }
    res.json({ ok: true });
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

  app.patch('/api/projects/:slug/discussions/:discussionId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    const detail = project ? store.getProjectDetail(project.slug, user.id) : null;
    const existing = detail?.discussions.find((d) => d.id === req.params.discussionId);
    if (!project || !existing) {
      res.status(404).json({ error: 'Discussion not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canEditContent(existing.userId, user.id, membership, user.platformRole)) {
      res.status(403).json({ error: 'You cannot edit this discussion.' });
      return;
    }
    const parsed = updateDiscussionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid discussion update.' });
      return;
    }
    const discussion = store.updateDiscussion(project.id, existing.id, parsed.data);
    res.json({ discussion });
  });

  app.delete('/api/projects/:slug/discussions/:discussionId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    const detail = project ? store.getProjectDetail(project.slug, user.id) : null;
    const existing = detail?.discussions.find((d) => d.id === req.params.discussionId);
    if (!project || !existing) {
      res.status(404).json({ error: 'Discussion not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canEditContent(existing.userId, user.id, membership, user.platformRole)) {
      res.status(403).json({ error: 'You cannot delete this discussion.' });
      return;
    }
    store.deleteDiscussion(project.id, existing.id);
    res.json({ ok: true });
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

  app.delete('/api/projects/:slug/discussions/:discussionId/comments/:commentId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const existing = store.findDiscussionComment(project.id, req.params.discussionId, req.params.commentId);
    if (!existing) {
      res.status(404).json({ error: 'Comment not found.' });
      return;
    }
    const membership = store.getMembership(project.id, user.id);
    if (!canEditContent(existing.userId, user.id, membership, user.platformRole)) {
      res.status(403).json({ error: 'You cannot delete this reply.' });
      return;
    }
    store.deleteDiscussionComment(project.id, req.params.discussionId, req.params.commentId);
    res.json({ ok: true });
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

  app.post('/api/contributions/:id/review', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = reviewContributionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid review payload.' });
      return;
    }
    const detail = store.getProjectDetail(parsed.data.projectSlug, user.id);
    const target = detail?.contributions.find((c) => c.id === req.params.id);
    if (!detail || !target) {
      res.status(404).json({ error: 'Contribution record not found.' });
      return;
    }
    if (!canApproveContribution(detail.viewerMembership, user.id, target.userId, user.platformRole)) {
      res.status(403).json({ error: 'Only a different project maintainer can review this contribution.' });
      return;
    }
    const reviewed = store.reviewContribution(target.id, user.id, parsed.data.decision, parsed.data.reviewNote);
    if (reviewed && 'error' in reviewed) {
      res.status(reviewed.status).json({ error: reviewed.error });
      return;
    }
    res.json({ contribution: reviewed });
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
    const reviewed = store.reviewContribution(target.id, user.id, 'approved', '');
    if (reviewed && 'error' in reviewed) {
      res.status(reviewed.status).json({ error: reviewed.error });
      return;
    }
    res.json({ contribution: reviewed });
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
    if ('error' in post) {
      res.status(post.status).json({ error: post.error });
      return;
    }
    res.status(201).json({ post });
  });

  app.patch('/api/community/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const existing = store.findCommunityPost(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (!canEditContent(existing.userId, user.id, null, user.platformRole)) {
      res.status(403).json({ error: 'You cannot edit this post.' });
      return;
    }
    const parsed = updateCommunityPostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid post update.' });
      return;
    }
    v3Handle?.recordPostRevision(existing.id, existing.title, existing.content, user.username);
    const post = store.updateCommunityPost(existing.id, user.id, parsed.data);
    res.json({ post });
  });

  app.delete('/api/community/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const existing = store.findCommunityPost(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (!canEditContent(existing.userId, user.id, null, user.platformRole)) {
      res.status(403).json({ error: 'You cannot delete this post.' });
      return;
    }
    store.deleteCommunityPost(existing.id);
    res.json({ ok: true });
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

  app.delete('/api/community/:id/comments/:commentId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const existing = store.findCommunityPost(req.params.id);
    const comment = existing?.comments.find((c) => c.id === req.params.commentId);
    if (!existing || !comment) {
      res.status(404).json({ error: 'Comment not found.' });
      return;
    }
    if (!canEditContent(comment.userId, user.id, null, user.platformRole)) {
      res.status(403).json({ error: 'You cannot delete this reply.' });
      return;
    }
    const post = store.deleteCommunityComment(existing.id, comment.id, user.id);
    res.json({ post });
  });

  // Moderation reports
  app.post('/api/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid report payload.' });
      return;
    }
    const result = store.createReport(user.id, parsed.data);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ report: result });
  });

  // Users, Dashboard, Notifications (match /me before /:username)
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

  app.get('/api/users/:username', (req, res) => {
    const profile = store.getUserProfileData(req.params.username);
    if (!profile) {
      res.status(404).json({ error: 'Developer profile not found.' });
      return;
    }
    res.json(profile);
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

  // GitHub integration status endpoint (OAuth start/callback handled in phase26Store)
  app.get('/api/github/status', (_req, res) => {
    const configured = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    res.json({
      configured,
      oauthReady: configured,
      message: configured
        ? 'GitHub OAuth is active with PKCE state verification and callback token exchange.'
        : 'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in server environment secrets to link accounts.',
    });
  });

  // Server-side Cloudflare Turnstile token verification endpoint
  app.post('/api/turnstile/verify', async (req, res) => {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) {
      res.status(501).json({ configured: false, success: false, error: 'Turnstile secret key is not configured.' });
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      res.status(400).json({ configured: true, success: false, error: 'Missing Turnstile verification token.' });
      return;
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const form = new URLSearchParams({ secret, response: token });
      const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      const data = (await verifyRes.json()) as { success?: boolean; 'error-codes'?: string[] };
      res.json({
        configured: true,
        success: Boolean(data.success),
        errorCodes: data['error-codes'] ?? [],
      });
    } catch {
      res.status(502).json({ configured: true, success: false, error: 'Failed to reach Turnstile verification endpoint.' });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  // Draftwork 2.0 Phases 2–6 modular routes
  const phase26 = registerPhase26Routes(app, store, requireAuth);
  // Draftwork 3.0 Workstreams 1–8 modular routes
  v3Handle = registerV3Routes(app, store, requireAuth, { logAudit: phase26.logAudit });
  // Draftwork 4.0 Professional Identity, Talent Marketplace & Freelance Economy routes
  registerV4Routes(app, store, requireAuth, { logAudit: phase26.logAudit });
  // Draftwork Network Social Discovery, Explainable Matching & Spaces/DM routes
  registerNetworkRoutes(app, store, requireAuth, {
    logAudit: (actorId, action, targetType, targetId) => {
      const actorUser = store.findUserById(actorId);
      phase26.logAudit(actorUser ? store.toPublicUser(actorUser) : null, null, action, targetType, targetId);
    },
  });
  // Draftwork v6 Extensions Registry, Append-Only Credits Ledger & Cloud control-plane routes
  registerV6Routes(app, store, requireAuth, { logAudit: phase26.logAudit });
  // Draftwork v7 Gaming Hub, Nysor missions, collaborative teams & immutable GP ledger routes
  registerV7GamingRoutes(app, store, requireAuth, { logAudit: phase26.logAudit });
  // Draftwork v8 Nysor Ranked Contributor Lobby, quest hierarchy, specializations & rank rooms
  registerV8NysorLobbyRoutes(app, store, requireAuth, { logAudit: phase26.logAudit });
  // THE ACADEMY — Personal AI Teacher, Curricula, Progress, Mastery, Forum & Video Discovery
  registerAcademyRoutes(app, store, requireAuth);

  // Ecosystem routes (migration 0021_draftwork_ecosystem.sql) run in Cloudflare Workers + D1.
  // Return an honest 501 JSON response in the local Express preview instead of falling through to SPA HTML.
  app.use(
    ['/api/challenges', '/api/guilds', '/api/collaboration', '/api/ecosystem', '/api/admin/ecosystem'],
    (_req, res) => {
      res.status(501).json({
        error: 'This ecosystem feature requires additive D1 migration 0021_draftwork_ecosystem.sql on the Cloudflare Workers + D1 backend.',
        status: 'migration_pending',
      });
    },
  );

  // Unified economy routes (migration 0022_unified_draftwork_economy.sql) run in Cloudflare Workers + D1.
  app.use(
    ['/api/economy', '/api/wallet', '/api/admin/economy'],
    (_req, res) => {
      res.status(501).json({
        error: 'The unified Draftwork Points (DP) wallet requires additive D1 migration 0022_unified_draftwork_economy.sql on the Cloudflare Workers + D1 backend.',
        status: 'migration_pending',
      });
    },
  );

  // Worker-only Gmail OAuth launch & admin test-email routes (Option A: callback lives on production Worker)
  app.use(['/api/email/gmail/oauth/start', '/api/admin/email/test'], (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator access is required.' });
      return;
    }
    res.status(501).json({
      error: 'Gmail OAuth authorization and live test-email delivery run on the production Cloudflare Workers backend.',
      status: 'worker_only',
    });
  });

  // Worker-only GitHub ecosystem routes (encryption & D1 cache require migration 0019/0020 on Cloudflare Workers)
  app.use(
    [
      '/api/github/repositories',
      '/api/github/profile',
      '/api/github/activity',
      '/api/github/analytics',
      '/api/github/capabilities',
      '/api/github/github-projects',
      '/api/github/notifications',
      '/api/github/organizations',
      '/api/github/import-project',
    ],
    (req, res) => {
      const user = requireAuth(req, res);
      if (!user) return;
      res.status(501).json({
        error: 'GitHub ecosystem integration requires encrypted token storage on the Cloudflare Workers + D1 backend (migrations 0019/0020).',
        status: 'worker_only',
      });
    },
  );
  app.use('/api/projects/:slug/github', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.status(501).json({
      error: 'Project GitHub sync and automation require the Cloudflare Workers + D1 backend (migration 0020).',
      status: 'worker_only',
    });
  });

  // Unknown API paths must never fall through to Vite/SPA HTML with HTTP 200.
  // Returning an explicit JSON 404 prevents apiRequest() callers from receiving null
  // and crashing later on fields such as projects, permissions, or user records.
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API endpoint not found in the local preview server.',
      code: 'API_ROUTE_NOT_FOUND',
      path: req.path,
    });
  });

  // Global error handler so malformed JSON or unexpected errors always return clean JSON on /api/*
  app.use((err: Error & { status?: number; type?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    next(err);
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
