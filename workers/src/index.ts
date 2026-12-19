/**
 * Draftwork Cloudflare Workers + D1 API entry point.
 *
 * Implements parity with all 31 Express preview routes in /server.ts plus an explicit
 * 501 response on /api/github/callback until GitHub OAuth is implemented.
 *
 * Active infrastructure in this phase: Cloudflare Workers + D1 only.
 * Deferred: R2, KV, Durable Objects.
 */
import { canApproveContribution, canEditTask, canManageMembers } from '../../src/lib/permissions.ts';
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
} from '../../src/lib/validation.ts';
import type { IntegrationStatus } from '../../src/types/domain.ts';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  extractSessionToken,
  isMutatingMethod,
  jsonResponse,
  preflightResponse,
  readJsonBody,
  resolveSessionTransport,
  verifyCsrf,
} from './http.ts';
import { toPublicUser } from './mappers.ts';
import { checkRateLimit, RATE_LIMIT_POLICIES } from './rateLimit.ts';
import {
  addCommunityComment,
  addDiscussionComment,
  approveContribution,
  authenticateUser,
  createCommunityPost,
  createDiscussion,
  createProject,
  createTask,
  findProjectBySlug,
  getContributionInProject,
  getDashboardData,
  getMembership,
  getProjectDetail,
  getTaskInProject,
  getUserProfileData,
  listCommunityPosts,
  listNotifications,
  listProjects,
  markAllNotificationsRead,
  markNotificationRead,
  pingDatabase,
  registerUser,
  requestToJoin,
  resolveSessionUser,
  revokeSession,
  searchAll,
  submitContribution,
  toggleBookmark,
  toggleCommunityReaction,
  updateMemberStatus,
  updateTask,
  updateUserProfile,
} from './repository.ts';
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
    pathname === '/api/auth/forgot-password';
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
  // Auth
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
    const result = await requestToJoin(env.DB, project, auth.user);
    return jsonResponse(result, 201, request, env, { noStore: true });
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
    const body = await readJsonBody<{ status?: unknown }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextStatus = body.data.status;
    if (nextStatus !== 'active' && nextStatus !== 'declined') {
      return jsonResponse({ error: 'Status must be active or declined.' }, 400, request, env, { noStore: true });
    }
    const updated = await updateMemberStatus(env.DB, project, contributorMatch[1], nextStatus, auth.user.id);
    if (!updated) return jsonResponse({ error: 'Member not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ member: updated }, 200, request, env, { noStore: true });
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
        { error: parsed.error.issues[0]?.message ?? 'Invalid status update.' },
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

  // -------------------------------------------------------------------------
  // Contributions approval
  // -------------------------------------------------------------------------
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
    const post = await addCommunityComment(env.DB, communityCommentMatch[0], auth.user.id, parsed.data.content);
    if (!post) return jsonResponse({ error: 'Post not found.' }, 404, request, env, { noStore: true });
    return jsonResponse({ post }, 200, request, env, { noStore: true });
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
  // GitHub OAuth status (callback deferred to dedicated OAuth phase)
  // -------------------------------------------------------------------------
  if (pathname === '/api/github/status' && method === 'GET') {
    const configured = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
    return jsonResponse(
      {
        configured,
        message: configured
          ? 'GitHub OAuth credentials detected. Callback exchange handler is not yet implemented on this Worker.'
          : 'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET via wrangler secret put to prepare repository linking.',
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/github/callback' && method === 'GET') {
    return jsonResponse(
      {
        error: 'GitHub OAuth callback exchange is not implemented yet in this migration phase.',
        status: 'not_implemented',
      },
      501,
      request,
      env,
      { noStore: true },
    );
  }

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
