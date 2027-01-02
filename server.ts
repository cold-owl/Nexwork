import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { PreviewStore } from './server/store.ts';
import {
  REALTIME_STATUS_ENDPOINT,
  REALTIME_TICKET_ENDPOINT,
  attachNocturneRealtimeHub,
  type NocturneRealtimeHub,
} from './server/realtimeHub.ts';
import {
  DEFAULT_PERSONALIZATION_PREFS,
  sanitizePersonalizationPrefs,
  type NocturnePersonalizationPrefs,
} from './src/lib/nocturnePersonalization.ts';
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
import { registerEconomyRoutes } from './server/economyRoutes.ts';
import { registerEcosystemRoutes } from './server/ecosystemRoutes.ts';
import { validateRuntimeConfig } from './src/lib/runtimeConfig.ts';
import type { RuntimeCapabilitiesResponse } from './src/lib/apiEndpointRegistry.ts';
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
    realtimeDurableObjects: 'unconfigured',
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
  const result = validateRuntimeConfig(process.env);
  return new Set(result.allowedOrigins);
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
  const configValidation = validateRuntimeConfig(process.env);
  if (configValidation.issues.length > 0) {
    for (const issue of configValidation.issues) {
      const logFn = issue.severity === 'error' ? console.error : console.warn;
      logFn(`[config:${issue.severity}] ${issue.key}: ${issue.message}`);
    }
    if (!configValidation.ok && process.env.REQUIRE_STRICT_CONFIG !== 'false' && (configValidation.environment === 'production' || configValidation.environment === 'staging')) {
      throw new Error(`Invalid ${configValidation.environment} configuration. Fix the reported environment variables before starting.`);
    }
  }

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
  let realtimeHub: NocturneRealtimeHub | null = null;
  const personalizationStore = new Map<string, NocturnePersonalizationPrefs>();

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
    const privateNoStorePrefixes = [
      '/api/auth/',
      '/api/wallet',
      '/api/admin/',
      '/api/users/me',
      '/api/dashboard',
      '/api/notifications',
      '/api/network/',
      '/api/academy/',
      '/api/github/',
      '/api/api-keys',
      '/api/ecosystem/me/',
      '/api/realtime/',
      '/api/economy/',
      '/api/ai/',
      '/api/hiring/',
      '/api/freelance/',
      '/api/disputes',
      '/api/attribution-disputes',
      '/api/eligibility/',
      '/api/portfolio/me',
      '/api/achievements/me',
      '/api/collaboration/applications/',
      '/api/extensions/me/',
      '/api/gaming/me',
      '/api/nysor/lobby/me',
      '/api/email/',
      '/api/health',
      '/api/integrations/health',
      '/api/turnstile/verify',
      '/api/notices/active',
    ];
    if (
      req.path.startsWith('/api/') &&
      (privateNoStorePrefixes.some((p) => req.path.startsWith(p)) ||
        Boolean(req.header('authorization')) ||
        Boolean(req.header('cookie')))
    ) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Health and integration readiness
  app.get('/api/health/ready', (_req, res) => {
    const ready = store instanceof PreviewStore;
    res.setHeader('Cache-Control', 'no-store');
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'degraded',
      db: ready,
      runtime: 'preview-express',
    });
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok', runtime: 'preview-express', integrations: getIntegrationStatus() });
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
    const sessionToken = extractSessionInfo(req).token;
    store.revokeSession(sessionToken);
    realtimeHub?.revokeSession(sessionToken);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout-all', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    store.revokeAllSessions(user.id);
    realtimeHub?.revokeUser(user.id);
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
    const currentToken = extractSessionInfo(req).token;
    const result = await store.changePassword(
      user.id,
      parsed.data.currentPassword,
      parsed.data.newPassword,
      currentToken,
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    realtimeHub?.revokeUser(user.id, currentToken);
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
    realtimeHub?.revokeUser(user.id);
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
    realtimeHub?.notifyMembershipChanged(project.slug, req.params.memberUserId);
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'task_created',
      `Created task: ${parsed.data.title}`,
      user.displayName,
    );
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'task_updated',
      `Updated task: ${existingTask.title}`,
      user.displayName,
    );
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'task_updated',
      `Removed task: ${existingTask.title}`,
      user.displayName,
    );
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'task_comment',
      `Commented on task in ${project.name}`,
      user.displayName,
    );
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'milestone_updated',
      `Created milestone: ${parsed.data.title}`,
      user.displayName,
    );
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'milestone_updated',
      `Updated milestone in ${project.name}`,
      user.displayName,
    );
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
    realtimeHub?.broadcastProjectUpdate(
      project.slug,
      'discussion_created',
      `Started discussion: ${parsed.data.title}`,
      user.displayName,
    );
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
    res.setHeader('Cache-Control', 'no-store');
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) {
      res.status(503).json({
        configured: false,
        success: false,
        code: 'CAPABILITY_UNAVAILABLE',
        error: 'Turnstile secret key is not configured.',
      });
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token || token.length > 4096) {
      res.status(400).json({ configured: true, success: false, error: 'Missing or invalid Turnstile verification token.' });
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

  // Draftwork Ecosystem & Unified Economy preview adapters (shared domain rules with Workers + D1)
  registerEcosystemRoutes(
    app,
    store,
    requireAuth,
    (req) => {
      const user = store.resolveSession(extractSessionInfo(req).token);
      return user ?? null;
    },
  );
  registerEconomyRoutes(app, store, requireAuth);

  // Canonical machine-readable runtime capabilities endpoint for truthful UI state
  app.get('/api/capabilities', (_req, res) => {
    const emailCfg = resolveEmailConfig(process.env);
    const githubOAuthReady = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    const turnstileReady = Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY);
    const aiReady = Boolean(process.env.AI_PROVIDER && process.env.AI_API_KEY);
    const academyAiReady = Boolean(process.env.ACADEMY_AI_API_KEY || process.env.GEMINI_API_KEY);
    const youtubeReady = Boolean(process.env.YOUTUBE_API_KEY);
    const payload: RuntimeCapabilitiesResponse = {
      runtime: 'preview-express',
      environment: configValidation.environment,
      capabilities: {
        corePlatform: { available: true, mode: 'preview-memory' },
        academy: { available: true, mode: 'preview-memory' },
        ecosystem: { available: true, mode: 'preview-memory', reason: 'In-memory preview store; production uses Cloudflare D1 (migration 0021).' },
        economy: { available: true, mode: 'preview-memory', reason: 'In-memory append-only preview ledger; production uses Cloudflare D1 (migrations 0022–0025).' },
        gmailOAuth: { available: false, mode: 'external-worker-only', reason: 'Gmail OAuth launch/callback runs on the Cloudflare Workers backend (migration 0018).' },
        emailDelivery: {
          available: emailCfg.configured,
          mode: emailCfg.configured ? 'live' : 'unconfigured',
          reason: emailCfg.configured ? undefined : 'Email provider credentials are not configured in this environment.',
        },
        githubOAuth: {
          available: githubOAuthReady,
          mode: githubOAuthReady ? 'live' : 'unconfigured',
          reason: githubOAuthReady ? undefined : 'Configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to enable OAuth linking.',
        },
        githubEcosystem: {
          available: false,
          mode: 'external-worker-only',
          reason: 'Encrypted GitHub token storage and D1 cache require the Cloudflare Workers backend (migrations 0019–0020).',
        },
        turnstile: {
          available: turnstileReady,
          mode: turnstileReady ? 'live' : 'unconfigured',
          reason: turnstileReady ? undefined : 'Configure TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY to enable verification.',
        },
        aiAssistant: {
          available: aiReady,
          mode: aiReady ? 'live' : 'unconfigured',
          reason: aiReady ? undefined : 'Configure AI_PROVIDER and AI_API_KEY to enable assistant execution.',
        },
        academyAi: {
          available: academyAiReady,
          mode: academyAiReady ? 'live' : 'unconfigured',
          reason: academyAiReady ? undefined : 'Configure ACADEMY_AI_API_KEY (or GEMINI_API_KEY) to enable AI-authored plans and mentor replies.',
        },
        youtubeSearch: {
          available: youtubeReady,
          mode: youtubeReady ? 'live' : 'unconfigured',
          reason: youtubeReady ? undefined : 'Configure YOUTUBE_API_KEY to enable live lesson video discovery.',
        },
        r2Storage: { available: false, mode: 'unconfigured', reason: 'Cloudflare R2 object storage is not configured in preview.' },
        cloudCompute: { available: false, mode: 'unconfigured', reason: 'Remote container compute provider is not configured.' },
        voiceChat: { available: false, mode: 'unconfigured', reason: 'Real-time voice transport provider is not configured.' },
        payments: { available: false, mode: 'unconfigured', reason: 'Real-money payment processing remains disabled until configured.' },
        realtime: {
          available: Boolean(realtimeHub),
          mode: realtimeHub ? 'preview-memory' : 'unconfigured',
          reason: 'Express WebSocket preview adapter; production uses Cloudflare Durable Objects (migration 0031).',
        },
      },
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  app.get(REALTIME_STATUS_ENDPOINT, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!realtimeHub) {
      res.json({
        available: false,
        mode: 'unconfigured',
        transport: 'none',
        wsPath: '/ws/nocturne',
        ticketEndpoint: REALTIME_TICKET_ENDPOINT,
        reason: 'Realtime hub is not attached in this server instance.',
      });
      return;
    }
    res.json(realtimeHub.getStatus());
  });

  app.post(REALTIME_TICKET_ENDPOINT, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = requireAuth(req, res);
    if (!user) return;
    if (!realtimeHub) {
      res.status(503).json({
        error: 'Realtime hub is not configured in this server instance.',
        code: 'REALTIME_UNCONFIGURED',
      });
      return;
    }
    const sessionToken = extractSessionInfo(req).token;
    const forwardedProto = req.header('x-forwarded-proto');
    const result = realtimeHub.issueTicket(
      user,
      sessionToken,
      req.header('origin'),
      req.header('host'),
      forwardedProto,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json(result.payload);
  });

  // Honest GitHub capability introspection for preview UI (never fabricates repo/profile data)
  app.get('/api/github/capabilities', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      connected: false,
      runtime: 'preview-express',
      capability: 'githubEcosystem',
      configured: false,
      reason: 'Encrypted GitHub ecosystem sync runs on the Cloudflare Workers + D1 backend (migrations 0019/0020).',
      tiers: {
        profile: false,
        repositories: false,
        issuesAndPulls: false,
        actions: false,
        organizations: false,
        projectsV2: false,
        notifications: false,
      },
    });
  });

  // Gmail OAuth launch & live test-email routes (callback lives on Cloudflare Workers)
  app.use(['/api/email/gmail/oauth/start', '/api/admin/email/test'], (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator access is required.' });
      return;
    }
    res.status(503).json({
      error: 'Gmail OAuth authorization and live test-email delivery run on the Cloudflare Workers backend with configured credentials.',
      code: 'CAPABILITY_UNAVAILABLE',
      capability: req.baseUrl.includes('oauth') ? 'gmailOAuth' : 'emailDelivery',
      configured: false,
      runtime: 'preview-express',
    });
  });

  // Explicit preview capability responses for GitHub repository subresources and packages.
  // These features require the encrypted token storage available only on the Worker + D1 runtime.
  const githubPreviewUnavailable = (req: express.Request, res: express.Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.status(503).json({
      error: 'GitHub repository content and package APIs require encrypted token storage on the Cloudflare Workers + D1 backend (migrations 0019/0020).',
      code: 'INTEGRATION_NOT_CONFIGURED',
      capability: 'githubEcosystem',
      configured: false,
      runtime: 'preview-express',
    });
  };
  app.all('/api/github/repositories/:owner/:repo/*', githubPreviewUnavailable);
  app.get('/api/github/packages', githubPreviewUnavailable);

  // GitHub Copilot is intentionally Worker-only: GitHub OAuth does not grant access to Copilot APIs.
  // The Worker endpoint returns an informational response without pretending Copilot access exists.

  // GitHub ecosystem endpoints requiring encrypted D1 token storage on Cloudflare Workers
  app.use(
    [
      '/api/github/repositories',
      '/api/github/profile',
      '/api/github/activity',
      '/api/github/analytics',
      '/api/github/github-projects',
      '/api/github/notifications',
      '/api/github/organizations',
      '/api/github/import-project',
    ],
    (req, res) => {
      const user = requireAuth(req, res);
      if (!user) return;
      res.status(503).json({
        error: 'GitHub ecosystem integration requires encrypted token storage on the Cloudflare Workers + D1 backend (migrations 0019/0020).',
        code: 'INTEGRATION_NOT_CONFIGURED',
        capability: 'githubEcosystem',
        configured: false,
        runtime: 'preview-express',
      });
    },
  );
  app.use('/api/projects/:slug/github', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.status(503).json({
      error: 'Project GitHub sync and automation require the Cloudflare Workers + D1 backend (migration 0020).',
      code: 'INTEGRATION_NOT_CONFIGURED',
      capability: 'githubEcosystem',
      configured: false,
      runtime: 'preview-express',
    });
  });

  // Nocturne Personalization & Live Presence endpoints
  app.get('/api/users/me/personalization', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const saved = personalizationStore.get(user.id) ?? sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
    res.json({ preferences: saved });
  });

  app.patch('/api/users/me/personalization', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const current = personalizationStore.get(user.id) ?? sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const merged = sanitizePersonalizationPrefs({ ...current, ...body });
    personalizationStore.set(user.id, merged);
    res.json({ preferences: merged });
  });

  app.delete('/api/users/me/personalization', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    personalizationStore.delete(user.id);
    res.json({ preferences: sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS) });
  });

  app.get('/api/presence/summary', (_req, res) => {
    res.json({ onlineCount: realtimeHub?.getOnlineCount() ?? 0 });
  });

  // Unknown API paths must never fall through to Vite/SPA HTML with HTTP 200.
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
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

  // Vite dev middleware (loaded dynamically so compiled production `node server.js` never requires vite)
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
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

  const httpServer = http.createServer(app);
  realtimeHub = attachNocturneRealtimeHub(httpServer, store, SESSION_COOKIE_NAME);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Draftwork preview server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
