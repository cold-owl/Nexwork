/**
 * Draftwork Cloudflare Workers + D1 API entry point.
 *
 * Implements full v1.0 parity with Express preview routes in /server.ts plus an explicit
 * 501 response on /api/github/callback until GitHub OAuth is implemented.
 *
 * Active infrastructure in this phase: Cloudflare Workers + D1 only.
 * Deferred: R2, KV, Durable Objects.
 */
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
} from '../../src/lib/permissions.ts';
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
} from '../../src/lib/validation.ts';
import type { IntegrationStatus } from '../../src/types/domain.ts';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  extractSessionToken,
  isMutatingMethod,
  jsonResponse,
  parseAllowedOrigins,
  preflightResponse,
  readJsonBody,
  resolveSessionTransport,
  verifyCsrf,
} from './http.ts';
import { toPublicUser } from './mappers.ts';
import { generateSessionToken, randomId, sha256Hex } from './crypto.ts';
import { checkRateLimit, RATE_LIMIT_POLICIES } from './rateLimit.ts';
import {
  addCommunityComment,
  addDiscussionComment,
  addTaskComment,
  approveContribution,
  authenticateUser,
  changePassword,
  createCommunityPost,
  createDiscussion,
  createMilestone,
  createProject,
  createReport,
  createTask,
  deactivateAccount,
  deleteCommunityComment,
  deleteCommunityPost,
  deleteDiscussion,
  deleteDiscussionComment,
  deleteMilestone,
  deleteTask,
  findProjectBySlug,
  getCommunityComment,
  getContributionInProject,
  getDashboardData,
  getDiscussionComment,
  getDiscussionInProject,
  getMembership,
  getProjectDetail,
  getRawCommunityPost,
  getTaskInProject,
  getUserProfileData,
  listCommunityPosts,
  listNotifications,
  listProjects,
  markAllNotificationsRead,
  markNotificationRead,
  pingDatabase,
  registerUser,
  removeMember,
  requestToJoin,
  resolveSessionUser,
  reviewContribution,
  revokeAllSessions,
  revokeSession,
  searchAll,
  submitContribution,
  toggleArchiveProject,
  toggleBookmark,
  toggleCommunityReaction,
  updateCommunityPost,
  updateDiscussion,
  updateMemberStatus,
  updateMilestone,
  updateProject,
  updateTask,
  updateUserProfile,
  withdrawJoinRequest,
} from './repository.ts';
import { handlePhase26WorkerRoute } from './phase26.ts';
import { handleV3WorkerRoute } from './v3.ts';
import { handleV4WorkerRoute } from './v4.ts';
import { handleNetworkWorkerRoute } from './network.ts';
import { handleV6WorkerRoute } from './v6.ts';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import { handleV8NysorLobbyWorkerRoute } from './v8NysorLobby.ts';
import type { Env } from './types.ts';

function getIntegrationStatus(env: Env): IntegrationStatus {
  return {
    runtime: 'cloudflare-workers',
    database: 'Cloudflare D1',
    githubOAuthConfigured: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
    turnstileConfigured: Boolean(env.TURNSTILE_SECRET_KEY),
    emailDeliveryConfigured: Boolean(env.RESEND_API_KEY),
    r2Configured: false,
    realtimeDurableObjects: 'planned',
  };
}

function matchPath(pathname: string, pattern: RegExp): string[] | null {
  const match = pathname.match(pattern);
  if (!match) return null;
  return match.slice(1).map((segment) => decodeURIComponent(segment));
}

async function handleApiRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return preflightResponse(request, env);
  }

  const transport = resolveSessionTransport(env);
  const { token, source: authSource } = extractSessionToken(request, env);

  // CSRF / Origin validation on all state-changing routes
  const csrf = verifyCsrf(request, env, authSource);
  if (!csrf.ok) {
    return jsonResponse({ error: csrf.error }, 403, request, env, { noStore: true });
  }

  // Rate limiting on auth and mutating routes (per-isolate; pair with WAF rules before public launch)
  const isAuthEndpoint =
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/register' ||
    pathname === '/api/auth/forgot-password' ||
    pathname === '/api/auth/change-password' ||
    pathname === '/api/auth/deactivate';
  if (isAuthEndpoint && method === 'POST') {
    const rl = await checkRateLimit(request, RATE_LIMIT_POLICIES.auth);
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Too many authentication attempts. Please wait before trying again.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'retry-after': String(rl.retryAfterSeconds) } },
      );
    }
  } else if (isMutatingMethod(method)) {
    const rl = await checkRateLimit(request, RATE_LIMIT_POLICIES.mutation);
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Rate limit exceeded. Please try again shortly.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'retry-after': String(rl.retryAfterSeconds) } },
      );
    }
  }

  // Helper to resolve required auth for protected routes
  const requireAuth = async () => {
    const user = await resolveSessionUser(env.DB, token);
    if (!user) {
      return {
        user: null,
        response: jsonResponse({ error: 'Sign in required for this action.' }, 401, request, env, {
          noStore: true,
        }),
      };
    }
    return { user, response: null };
  };

  // -------------------------------------------------------------------------
  // Health & Config
  // -------------------------------------------------------------------------
  if (pathname === '/api/health' && method === 'GET') {
    const d1Ok = await pingDatabase(env.DB);
    return jsonResponse(
      {
        status: d1Ok ? 'ok' : 'degraded',
        runtime: 'cloudflare-workers',
        integrations: getIntegrationStatus(env),
        bindings: {
          d1: d1Ok,
          r2: false,
          kv: false,
          durableObjects: false,
          turnstile: Boolean(env.TURNSTILE_SECRET_KEY),
          githubOAuth: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
          emailDelivery: Boolean(env.RESEND_API_KEY),
        },
        sessionTransport: transport,
      },
      d1Ok ? 200 : 503,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/config/integrations' && method === 'GET') {
    return jsonResponse(getIntegrationStatus(env), 200, request, env);
  }

  // -------------------------------------------------------------------------
  // Auth & Account Security
  // -------------------------------------------------------------------------
  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = registerSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid registration data.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await registerUser(env.DB, parsed.data);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    const setCookie = transport === 'bearer' ? undefined : buildSessionCookie(result.token, env);
    const payload = transport === 'cookie' ? { user: result.user } : result;
    return jsonResponse(payload, 201, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = loginSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid credentials.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await authenticateUser(env.DB, parsed.data.email, parsed.data.password);
    if (!result) {
      return jsonResponse({ error: 'Incorrect email or password.' }, 401, request, env, { noStore: true });
    }
    const setCookie = transport === 'bearer' ? undefined : buildSessionCookie(result.token, env);
    const payload = transport === 'cookie' ? { user: result.user } : result;
    return jsonResponse(payload, 200, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await revokeSession(env.DB, token);
    const setCookie = transport === 'bearer' ? undefined : buildClearSessionCookie(env);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/logout-all' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    await revokeAllSessions(env.DB, auth.user.id);
    const setCookie = transport === 'bearer' ? undefined : buildClearSessionCookie(env);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/change-password' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = changePasswordSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid password change request.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await changePassword(env.DB, auth.user, parsed.data.currentPassword, parsed.data.newPassword, token);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    return jsonResponse(result, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/auth/deactivate' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = deactivateAccountSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Type DEACTIVATE and enter your password.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await deactivateAccount(env.DB, auth.user, parsed.data.password);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    const setCookie = transport === 'bearer' ? undefined : buildClearSessionCookie(env);
    return jsonResponse(result, 200, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = await resolveSessionUser(env.DB, token);
    return jsonResponse({ user: user ? toPublicUser(user) : null }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/auth/forgot-password' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = forgotPasswordSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Enter a valid email.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const emailConfigured = Boolean(env.RESEND_API_KEY);
    return jsonResponse(
      {
        accepted: true,
        emailDeliveryConfigured: emailConfigured,
        message: emailConfigured
          ? 'If an account exists for that address, a reset link has been queued.'
          : 'Password reset flow validated. Transactional email delivery is not configured on this Worker yet.',
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------
  if (pathname === '/api/search' && method === 'GET') {
    const viewer = await resolveSessionUser(env.DB, token);
    const results = await searchAll(env.DB, url.searchParams.get('q') ?? '', viewer?.id ?? null);
    return jsonResponse(results, 200, request, env);
  }

  // -------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------
  if (pathname === '/api/projects' && method === 'GET') {
    const viewer = await resolveSessionUser(env.DB, token);
    const projects = await listProjects(env.DB, viewer?.id ?? null, {
      category: url.searchParams.get('category'),
      query: url.searchParams.get('q'),
    });
    return jsonResponse({ projects }, 200, request, env);
  }

  if (pathname === '/api/projects' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createProjectSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid project payload.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const project = await createProject(env.DB, auth.user.id, parsed.data);
    return jsonResponse({ project }, 201, request, env, { noStore: true });
  }

  // Nested project routes (match before generic /api/projects/:slug)
  const archiveMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/archive$/);
  if (archiveMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, archiveMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    if (!canArchiveProject(project.owner_id, auth.user.id, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only the project owner can archive or restore this project.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const body = await readJsonBody<{ archived?: unknown }>(request);
    const archive = body.ok && typeof body.data.archived === 'boolean' ? body.data.archived : true;
    const updated = await toggleArchiveProject(env.DB, project, auth.user.id, archive);
    return jsonResponse({ project: updated }, 200, request, env, { noStore: true });
  }

  const bookmarkMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/bookmark$/);
  if (bookmarkMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, bookmarkMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const bookmarked = await toggleBookmark(env.DB, auth.user.id, project.id);
    return jsonResponse({ bookmarked }, 200, request, env, { noStore: true });
  }

  const joinMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/join$/);
  if (joinMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, joinMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    let note: { message?: string; skills?: string } = {};
    const body = await readJsonBody(request);
    if (body.ok && body.data) {
      const parsed = joinRequestSchema.safeParse(body.data);
      if (!parsed.success) {
        return jsonResponse(
          { error: parsed.error.issues[0]?.message ?? 'Invalid join request.' },
          400,
          request,
          env,
          { noStore: true },
        );
      }
      note = parsed.data;
    }
    const result = await requestToJoin(env.DB, project, auth.user, note);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.statusCode, request, env, { noStore: true });
    }
    return jsonResponse(result, 201, request, env, { noStore: true });
  }

  if (joinMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, joinMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const removed = await withdrawJoinRequest(env.DB, project.id, auth.user.id);
    if (!removed) return jsonResponse({ error: 'No pending join request found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const contributorMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/contributors\/([^/]+)$/);
  if (contributorMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, contributorMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const actorMembership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canManageMembers(actorMembership, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only project owners or maintainers can update membership.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateMemberSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid member update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const updated = await updateMemberStatus(env.DB, project, contributorMatch[1], parsed.data, auth.user.id);
    if (!updated) return jsonResponse({ error: 'Member not found.' }, 404, request, env, { noStore: true });
    if ('error' in updated) {
      return jsonResponse({ error: updated.error }, updated.status, request, env, { noStore: true });
    }
    return jsonResponse({ member: updated }, 200, request, env, { noStore: true });
  }

  if (contributorMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, contributorMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const targetMember = await getMembership(env.DB, project.id, contributorMatch[1]);
    if (!targetMember) return jsonResponse({ error: 'Member not found.' }, 404, request, env, { noStore: true });
    const actorMembership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canRemoveMember(actorMembership, targetMember.role, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only maintainers can remove non-owner members.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await removeMember(env.DB, project, contributorMatch[1], auth.user.id);
    if (typeof result === 'object' && 'error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const taskCommentsMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/tasks\/([^/]+)\/comments$/);
  if (taskCommentsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, taskCommentsMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const existingTask = await getTaskInProject(env.DB, project.id, taskCommentsMatch[1]);
    if (!existingTask) return jsonResponse({ error: 'Task not found.' }, 404, request, env, { noStore: true });
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createCommentSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid comment.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const comment = await addTaskComment(env.DB, project, existingTask, auth.user, parsed.data.content);
    return jsonResponse({ comment }, 201, request, env, { noStore: true });
  }

  const tasksMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/tasks$/);
  if (tasksMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, tasksMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!membership || membership.membershipStatus !== 'active') {
      return jsonResponse({ error: 'Join the project team to create tasks.' }, 403, request, env, {
        noStore: true,
      });
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createTaskSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid task.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const task = await createTask(env.DB, project, auth.user.id, parsed.data);
    if ('error' in task) {
      return jsonResponse({ error: task.error }, task.status, request, env, { noStore: true });
    }
    return jsonResponse({ task }, 201, request, env, { noStore: true });
  }

  const taskItemMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/tasks\/([^/]+)$/);
  if (taskItemMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, taskItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const existingTask = await getTaskInProject(env.DB, project.id, taskItemMatch[1]);
    if (!existingTask) return jsonResponse({ error: 'Task not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canEditTask(membership, auth.user.id, existingTask.assignedUserId, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only maintainers or the assigned contributor can update this task.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateTaskStatusSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid task update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const updated = await updateTask(env.DB, project, existingTask, auth.user.id, parsed.data);
    if ('error' in updated) {
      return jsonResponse({ error: updated.error }, updated.status, request, env, { noStore: true });
    }
    return jsonResponse({ task: updated }, 200, request, env, { noStore: true });
  }

  if (taskItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, taskItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const existingTask = await getTaskInProject(env.DB, project.id, taskItemMatch[1]);
    if (!existingTask) return jsonResponse({ error: 'Task not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canDeleteTask(membership, auth.user.id, existingTask.creatorId, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only maintainers or the task creator can delete this task.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    await deleteTask(env.DB, project, existingTask.id, existingTask.title, auth.user.id);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const milestonesMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/milestones$/);
  if (milestonesMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, milestonesMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canManageMilestones(membership, auth.user.platform_role)) {
      return jsonResponse({ error: 'Only maintainers can create milestones.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createMilestoneSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid milestone.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const milestone = await createMilestone(env.DB, project, auth.user.id, parsed.data);
    return jsonResponse({ milestone }, 201, request, env, { noStore: true });
  }

  const milestoneItemMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/milestones\/([^/]+)$/);
  if (milestoneItemMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, milestoneItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canManageMilestones(membership, auth.user.platform_role)) {
      return jsonResponse({ error: 'Only maintainers can update milestones.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateMilestoneSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid milestone update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const milestone = await updateMilestone(env.DB, project, milestoneItemMatch[1], auth.user.id, parsed.data);
    if (!milestone) return jsonResponse({ error: 'Milestone not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ milestone }, 200, request, env, { noStore: true });
  }

  if (milestoneItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, milestoneItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canManageMilestones(membership, auth.user.platform_role)) {
      return jsonResponse({ error: 'Only maintainers can delete milestones.' }, 403, request, env, { noStore: true });
    }
    const ok = await deleteMilestone(env.DB, project, milestoneItemMatch[1], auth.user.id);
    if (!ok) return jsonResponse({ error: 'Milestone not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const discussionCommentItemMatch = matchPath(
    pathname,
    /^\/api\/projects\/([^/]+)\/discussions\/([^/]+)\/comments\/([^/]+)$/,
  );
  if (discussionCommentItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, discussionCommentItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const existing = await getDiscussionComment(
      env.DB,
      project.id,
      discussionCommentItemMatch[1],
      discussionCommentItemMatch[2],
    );
    if (!existing) return jsonResponse({ error: 'Comment not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canEditContent(existing.user_id, auth.user.id, membership, auth.user.platform_role)) {
      return jsonResponse({ error: 'You cannot delete this reply.' }, 403, request, env, { noStore: true });
    }
    await deleteDiscussionComment(env.DB, existing.id);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const discussionCommentMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/discussions\/([^/]+)\/comments$/);
  if (discussionCommentMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, discussionCommentMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createCommentSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid comment.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const comment = await addDiscussionComment(
      env.DB,
      project,
      discussionCommentMatch[1],
      auth.user,
      parsed.data.content,
    );
    if (!comment) return jsonResponse({ error: 'Discussion not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ comment }, 201, request, env, { noStore: true });
  }

  const discussionItemMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/discussions\/([^/]+)$/);
  if (discussionItemMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, discussionItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const existing = await getDiscussionInProject(env.DB, project.id, discussionItemMatch[1]);
    if (!existing) return jsonResponse({ error: 'Discussion not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canEditContent(existing.user_id, auth.user.id, membership, auth.user.platform_role)) {
      return jsonResponse({ error: 'You cannot edit this discussion.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateDiscussionSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid discussion update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const discussion = await updateDiscussion(env.DB, project.id, existing, parsed.data);
    return jsonResponse({ discussion }, 200, request, env, { noStore: true });
  }

  if (discussionItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, discussionItemMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const existing = await getDiscussionInProject(env.DB, project.id, discussionItemMatch[1]);
    if (!existing) return jsonResponse({ error: 'Discussion not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canEditContent(existing.user_id, auth.user.id, membership, auth.user.platform_role)) {
      return jsonResponse({ error: 'You cannot delete this discussion.' }, 403, request, env, { noStore: true });
    }
    await deleteDiscussion(env.DB, project.id, existing.id);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const discussionsMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/discussions$/);
  if (discussionsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, discussionsMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createDiscussionSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid discussion.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const discussion = await createDiscussion(env.DB, project, auth.user, parsed.data);
    return jsonResponse({ discussion }, 201, request, env, { noStore: true });
  }

  const projectContributionsMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)\/contributions$/);
  if (projectContributionsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, projectContributionsMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createContributionSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid contribution record.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const contribution = await submitContribution(env.DB, project, auth.user, parsed.data);
    return jsonResponse({ contribution }, 201, request, env, { noStore: true });
  }

  const projectSlugMatch = matchPath(pathname, /^\/api\/projects\/([^/]+)$/);
  if (projectSlugMatch && method === 'GET') {
    const viewer = await resolveSessionUser(env.DB, token);
    const project = await getProjectDetail(env.DB, projectSlugMatch[0], viewer?.id ?? null);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    return jsonResponse({ project }, 200, request, env);
  }

  if (projectSlugMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await findProjectBySlug(env.DB, projectSlugMatch[0]);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const membership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canEditProject(membership, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only project owners or maintainers can edit project settings.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateProjectSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid project update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const updated = await updateProject(env.DB, project, auth.user.id, parsed.data);
    return jsonResponse({ project: updated }, 200, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // Contributions review & approval
  // -------------------------------------------------------------------------
  const reviewMatch = matchPath(pathname, /^\/api\/contributions\/([^/]+)\/review$/);
  if (reviewMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = reviewContributionSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid review payload.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const project = await findProjectBySlug(env.DB, parsed.data.projectSlug);
    const target = project ? await getContributionInProject(env.DB, reviewMatch[0], project.id) : null;
    if (!project || !target) {
      return jsonResponse({ error: 'Contribution record not found.' }, 404, request, env, { noStore: true });
    }
    const reviewerMembership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canApproveContribution(reviewerMembership, auth.user.id, target.user_id, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only a different project maintainer can review this contribution.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await reviewContribution(
      env.DB,
      project,
      target,
      auth.user.id,
      parsed.data.decision,
      parsed.data.reviewNote,
    );
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    return jsonResponse(result, 200, request, env, { noStore: true });
  }

  const approveMatch = matchPath(pathname, /^\/api\/contributions\/([^/]+)\/approve$/);
  if (approveMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ projectSlug?: unknown }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const slug = typeof body.data.projectSlug === 'string' ? body.data.projectSlug : '';
    const project = slug ? await findProjectBySlug(env.DB, slug) : null;
    const target = project ? await getContributionInProject(env.DB, approveMatch[0], project.id) : null;
    if (!project || !target) {
      return jsonResponse({ error: 'Contribution record not found.' }, 404, request, env, { noStore: true });
    }
    const reviewerMembership = await getMembership(env.DB, project.id, auth.user.id);
    if (!canApproveContribution(reviewerMembership, auth.user.id, target.user_id, auth.user.platform_role)) {
      return jsonResponse(
        { error: 'Only a different project maintainer can approve this contribution.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await approveContribution(env.DB, project, target, auth.user.id);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    return jsonResponse(result, 200, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // Community
  // -------------------------------------------------------------------------
  if (pathname === '/api/community' && method === 'GET') {
    const viewer = await resolveSessionUser(env.DB, token);
    const posts = await listCommunityPosts(env.DB, viewer?.id ?? null);
    return jsonResponse({ posts }, 200, request, env);
  }

  if (pathname === '/api/community' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createCommunityPostSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid post.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await createCommunityPost(env.DB, auth.user.id, parsed.data);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    return jsonResponse({ post: result }, 201, request, env, { noStore: true });
  }

  const reactMatch = matchPath(pathname, /^\/api\/community\/([^/]+)\/react$/);
  if (reactMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const post = await toggleCommunityReaction(env.DB, reactMatch[0], auth.user.id);
    if (!post) return jsonResponse({ error: 'Post not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ post }, 200, request, env, { noStore: true });
  }

  const communityCommentItemMatch = matchPath(pathname, /^\/api\/community\/([^/]+)\/comments\/([^/]+)$/);
  if (communityCommentItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const existing = await getCommunityComment(env.DB, communityCommentItemMatch[0], communityCommentItemMatch[1]);
    if (!existing) return jsonResponse({ error: 'Comment not found.' }, 404, request, env, { noStore: true });
    if (!canEditContent(existing.user_id, auth.user.id, null, auth.user.platform_role)) {
      return jsonResponse({ error: 'You cannot delete this reply.' }, 403, request, env, { noStore: true });
    }
    const post = await deleteCommunityComment(
      env.DB,
      communityCommentItemMatch[0],
      communityCommentItemMatch[1],
      auth.user.id,
    );
    return jsonResponse({ post }, 200, request, env, { noStore: true });
  }

  const communityCommentMatch = matchPath(pathname, /^\/api\/community\/([^/]+)\/comments$/);
  if (communityCommentMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createCommentSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid reply.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const post = await addCommunityComment(
      env.DB,
      communityCommentMatch[0],
      auth.user.id,
      parsed.data.content,
      auth.user.display_name,
    );
    if (!post) return jsonResponse({ error: 'Post not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ post }, 200, request, env, { noStore: true });
  }

  const communityPostItemMatch = matchPath(pathname, /^\/api\/community\/([^/]+)$/);
  if (communityPostItemMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const existing = await getRawCommunityPost(env.DB, communityPostItemMatch[0]);
    if (!existing) return jsonResponse({ error: 'Post not found.' }, 404, request, env, { noStore: true });
    if (!canEditContent(existing.user_id, auth.user.id, null, auth.user.platform_role)) {
      return jsonResponse({ error: 'You cannot edit this post.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateCommunityPostSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid post update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const post = await updateCommunityPost(env.DB, existing.id, auth.user.id, parsed.data);
    return jsonResponse({ post }, 200, request, env, { noStore: true });
  }

  if (communityPostItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const existing = await getRawCommunityPost(env.DB, communityPostItemMatch[0]);
    if (!existing) return jsonResponse({ error: 'Post not found.' }, 404, request, env, { noStore: true });
    if (!canEditContent(existing.user_id, auth.user.id, null, auth.user.platform_role)) {
      return jsonResponse({ error: 'You cannot delete this post.' }, 403, request, env, { noStore: true });
    }
    await deleteCommunityPost(env.DB, existing.id);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // Moderation Reports
  // -------------------------------------------------------------------------
  if (pathname === '/api/reports' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = createReportSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid report payload.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const result = await createReport(env.DB, auth.user.id, parsed.data);
    if ('error' in result) {
      return jsonResponse({ error: result.error }, result.status, request, env, { noStore: true });
    }
    return jsonResponse({ report: result }, 201, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // Users (explicitly match /api/users/me BEFORE /api/users/:username)
  // -------------------------------------------------------------------------
  if (pathname === '/api/users/me' && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = updateProfileSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid profile update.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }
    const updated = await updateUserProfile(env.DB, auth.user.id, parsed.data);
    return jsonResponse({ user: updated }, 200, request, env, { noStore: true });
  }

  const userMatch = matchPath(pathname, /^\/api\/users\/([^/]+)$/);
  if (userMatch && method === 'GET') {
    const profile = await getUserProfileData(env.DB, userMatch[0]);
    if (!profile) {
      return jsonResponse({ error: 'Developer profile not found.' }, 404, request, env);
    }
    return jsonResponse(profile, 200, request, env);
  }

  // -------------------------------------------------------------------------
  // Dashboard & Notifications
  // -------------------------------------------------------------------------
  if (pathname === '/api/dashboard' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const data = await getDashboardData(env.DB, auth.user);
    return jsonResponse(data, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/notifications' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const notifications = await listNotifications(env.DB, auth.user.id);
    return jsonResponse({ notifications }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/notifications/read-all' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    await markAllNotificationsRead(env.DB, auth.user.id);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const notifReadMatch = matchPath(pathname, /^\/api\/notifications\/([^/]+)\/read$/);
  if (notifReadMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    await markNotificationRead(env.DB, auth.user.id, notifReadMatch[0]);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  // -------------------------------------------------------------------------
  // GitHub account linking (OAuth tokens are never persisted)
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/status' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const identity = await env.DB.prepare(
      'SELECT github_username, github_url FROM github_identities WHERE user_id = ? LIMIT 1',
    ).bind(auth.user.id).first<{ github_username: string; github_url: string }>();
    const configured = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
    return jsonResponse({
      configured,
      linked: Boolean(identity),
      githubUsername: identity?.github_username ?? null,
      githubUrl: identity?.github_url ?? null,
      message: configured
        ? (identity ? 'GitHub account connected.' : 'GitHub OAuth is ready to connect.')
        : 'GitHub OAuth credentials have not been configured.',
    }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/link' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
      return jsonResponse({ error: 'GitHub OAuth is not configured.' }, 503, request, env, { noStore: true });
    }
    const origin = request.headers.get('origin');
    if (!origin || !parseAllowedOrigins(env).includes(origin)) {
      return jsonResponse({ error: 'A valid allowed frontend origin is required.' }, 403, request, env, { noStore: true });
    }
    const existing = await env.DB.prepare(
      'SELECT id FROM github_identities WHERE user_id = ? LIMIT 1',
    ).bind(auth.user.id).first<{ id: string }>();
    if (existing) {
      return jsonResponse({ error: 'A GitHub account is already connected. Disconnect it before linking another.' }, 409, request, env, { noStore: true });
    }
    const state = generateSessionToken();
    const stateHash = await sha256Hex(state);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
    await env.DB.prepare(
      'DELETE FROM github_oauth_states WHERE expires_at <= ?',
    ).bind(now.toISOString()).run();
    await env.DB.prepare(
      'INSERT INTO github_oauth_states (state_hash, user_id, expires_at, frontend_origin, created_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(stateHash, auth.user.id, expiresAt, origin, now.toISOString()).run();

    const callbackUrl = new URL('/api/github/callback', url.origin).toString();
    const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
    authorizeUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
    authorizeUrl.searchParams.set('redirect_uri', callbackUrl);
    authorizeUrl.searchParams.set('scope', 'read:user');
    authorizeUrl.searchParams.set('state', state);
    return jsonResponse({ authorizationUrl: authorizeUrl.toString() }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/link' && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    await env.DB.prepare('DELETE FROM github_identities WHERE user_id = ?').bind(auth.user.id).run();
    await env.DB.prepare(
      'UPDATE users SET github_username = NULL, github_url = NULL, updated_at = ? WHERE id = ?',
    ).bind(new Date().toISOString(), auth.user.id).run();
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/github/callback' && method === 'GET') {
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    const oauthError = url.searchParams.get('error');
    if (!state || state.length > 512) {
      return new Response('Invalid or missing GitHub OAuth state.', { status: 400 });
    }
    const stateHash = await sha256Hex(state);
    const now = new Date().toISOString();
    const savedState = await env.DB.prepare(
      'DELETE FROM github_oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING user_id, frontend_origin',
    ).bind(stateHash, now).first<{ user_id: string; frontend_origin: string }>();
    if (!savedState) {
      return new Response('GitHub connection request expired or was already used. Return to Draftwork and try again.', { status: 400 });
    }
    const frontendOrigin = parseAllowedOrigins(env).includes(savedState.frontend_origin)
      ? savedState.frontend_origin
      : null;
    if (!frontendOrigin) return new Response('Invalid OAuth return origin.', { status: 400 });
    const redirectBack = (status: string) => {
      const target = new URL('/settings', frontendOrigin);
      target.searchParams.set('github', status);
      return Response.redirect(target.toString(), 302);
    };
    if (oauthError || !code) return redirectBack('cancelled');
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return redirectBack('unconfigured');

    const callbackUrl = new URL('/api/github/callback', url.origin).toString();
    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: callbackUrl,
      }),
    });
    if (!tokenResponse.ok) return redirectBack('exchange_failed');
    const tokenPayload = await tokenResponse.json() as { access_token?: string; error?: string };
    if (!tokenPayload.access_token) return redirectBack('exchange_failed');

    const profileResponse = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${tokenPayload.access_token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Draftwork',
      },
    });
    if (!profileResponse.ok) return redirectBack('profile_failed');
    const profile = await profileResponse.json() as { id?: number; login?: string; html_url?: string };
    if (!Number.isSafeInteger(profile.id) || !profile.login || !profile.html_url) {
      return redirectBack('profile_failed');
    }

    const githubUserId = String(profile.id);
    const timestamp = new Date().toISOString();
    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO github_identities (id, user_id, github_user_id, github_username, github_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(randomId('ghid'), savedState.user_id, githubUserId, profile.login, profile.html_url, timestamp, timestamp),
        env.DB.prepare(
          'UPDATE users SET github_username = ?, github_url = ?, updated_at = ? WHERE id = ?',
        ).bind(profile.login, profile.html_url, timestamp, savedState.user_id),
      ]);
    } catch {
      const conflict = await env.DB.prepare(
        'SELECT user_id FROM github_identities WHERE user_id = ? OR github_user_id = ? LIMIT 1',
      ).bind(savedState.user_id, githubUserId).first<{ user_id: string }>();
      return redirectBack(conflict ? 'already_linked' : 'link_failed');
    }
    return redirectBack('connected');
  }

  const phase26Response = await handlePhase26WorkerRoute(request, env, pathname, method, requireAuth);
  if (phase26Response) return phase26Response;

  const v3Response = await handleV3WorkerRoute(request, env, pathname, method, requireAuth);
  if (v3Response) return v3Response;

  const v4Response = await handleV4WorkerRoute(request, env, pathname, method, requireAuth);
  if (v4Response) return v4Response;

  const networkResponse = await handleNetworkWorkerRoute(request, env, pathname, method, requireAuth);
  if (networkResponse) return networkResponse;

  const v6Response = await handleV6WorkerRoute(request, env, pathname, method, requireAuth);
  if (v6Response) return v6Response;

  const v7GamingResponse = await handleV7GamingWorkerRoute(request, env, pathname, method, requireAuth);
  if (v7GamingResponse) return v7GamingResponse;

  const v8NysorLobbyResponse = await handleV8NysorLobbyWorkerRoute(request, env, pathname, method, requireAuth);
  if (v8NysorLobbyResponse) return v8NysorLobbyResponse;

  return jsonResponse({ error: 'Not found', path: pathname }, 404, request, env);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleApiRequest(request, env);
    } catch {
      // Never log secrets, passwords, tokens, request bodies, or leak internal stack traces
      return jsonResponse({ error: 'Internal server error.' }, 500, request, env, { noStore: true });
    }
  },
};
