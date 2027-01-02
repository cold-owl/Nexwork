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
  DEFAULT_PERSONALIZATION_PREFS,
  parsePersonalizationPrefs,
  sanitizePersonalizationPrefs,
  sanitizePersonalizationPrefsPatch,
} from '../../src/lib/nocturnePersonalization.ts';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  extractSessionToken,
  isMutatingMethod,
  jsonResponse,
  preflightResponse,
  readJsonBody,
  resolveRequestId,
  resolveSessionTransport,
  verifyCsrf,
} from './http.ts';
import { toPublicUser } from './mappers.ts';
import { checkDistributedRateLimit, extractTrustedClientIp, RATE_LIMIT_POLICIES } from './rateLimit.ts';
import {
  TRUSTED_PROXY_IP_HEADERS,
  type TrustedProxyIpFailureReason,
  verifyTrustedProxyIpDetailed,
} from '../../src/lib/trustedProxyIp.ts';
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
import { resolveEmailConfig } from '../../src/lib/email.ts';
import { handleEmailWorkerRoute } from './email.ts';
import { getGithubOAuthStatus, handleGithubWorkerRoute } from './github.ts';
import { handleGithubEcosystemRoute } from './githubEcosystem.ts';
import { handleNetworkWorkerRoute } from './network.ts';
import { handleV6WorkerRoute } from './v6.ts';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import { handleV8NysorLobbyWorkerRoute } from './v8NysorLobby.ts';
import { handleEcosystemWorkerRoute } from './ecosystem.ts';
import { handleEconomyWorkerRoute } from './economy.ts';
import { handleAcademyWorkerRoute } from './academy.ts';
import { getAiAssistantProviderStatus, handleAiAssistantWorkerRoute } from './aiAssistant.ts';
import {
  getRealtimeStatus,
  handleRealtimeHttpRoute,
  handleRealtimeWebSocketUpgrade,
  isRealtimeConfigured,
  notifyRealtimeMembershipChanged,
  notifyRealtimeSessionRevoked,
  notifyRealtimeUserRevoked,
} from './realtime.ts';
export { NocturneRealtimeHubDO } from './realtimeDo.ts';
export { NocturneWorldDirectoryDO } from './worldDirectoryDo.ts';
import { handleWorldServersRoute } from './worldServers.ts';
import { NOCTURNE_WS_PATH } from '../../src/lib/nocturneRealtime.ts';
import type { RuntimeCapabilitiesResponse } from '../../src/lib/apiEndpointRegistry.ts';
import {
  evaluateOriginConfigReadiness,
  normalizeEnvironment,
  parseCanonicalAppOrigin,
} from '../../src/lib/runtimeConfig.ts';
import { resolveAiProviderConfig, toPublicAiDiagnostics } from '../../src/lib/aiProviderConfig.ts';
import type { Env } from './types.ts';

function getIntegrationStatus(env: Env): IntegrationStatus {
  const email = resolveEmailConfig(env);
  const github = getGithubOAuthStatus(env);
  return {
    runtime: 'cloudflare-workers',
    database: 'Cloudflare D1',
    githubOAuthConfigured: github.oauthReady,
    turnstileConfigured: Boolean(env.TURNSTILE_SECRET_KEY),
    emailDeliveryConfigured: email.configured,
    emailProvider: email.provider,
    r2Configured: false,
    realtimeDurableObjects: isRealtimeConfigured(env) ? 'configured' : 'unconfigured',
  };
}

async function hasD1Table(env: Env, tableName: 'rate_limit_events' | 'user_personalization'): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    ).bind(tableName).first<{ name: string }>();
    return Boolean(row?.name);
  } catch {
    return false;
  }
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

async function handleApiRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (pathname === NOCTURNE_WS_PATH) {
    return handleRealtimeWebSocketUpgrade(request, env);
  }

  if (method === 'OPTIONS') {
    return preflightResponse(request, env);
  }

  const requestId = resolveRequestId(request);
  const transport = resolveSessionTransport(env);
  const { token, source: authSource } = extractSessionToken(request, env);
  const proxyVerification = await verifyTrustedProxyIpDetailed(
    request.headers,
    env.PROXY_IP_HMAC_SECRET,
    method,
    pathname,
  );
  const verifiedProxyIp = proxyVerification.ok ? proxyVerification.clientIp : null;
  const trustedClientIp = verifiedProxyIp ?? extractTrustedClientIp(request);
  const isPagesProxyHop = request.headers.get(TRUSTED_PROXY_IP_HEADERS.hop) === 'pages';
  const isStrictEnvironment = ['production', 'staging'].includes((env.ENVIRONMENT ?? '').toLowerCase());

  const proxyFailureRemediation: Record<TrustedProxyIpFailureReason, string> = {
    secret_missing: 'Set PROXY_IP_HMAC_SECRET (32+ characters, identical value) in both Cloudflare Pages and Worker secrets.',
    secret_too_short: 'Replace PROXY_IP_HMAC_SECRET with a random secret of at least 32 characters in both Pages and Worker secrets.',
    headers_missing: 'Ensure PROXY_IP_HMAC_SECRET is configured in Cloudflare Pages and requests arrive via Cloudflare edge (with cf-connecting-ip).',
    invalid_ip: 'Verify the Pages proxy forwards Cloudflare cf-connecting-ip unchanged when signing requests.',
    invalid_timestamp: 'Verify the Pages proxy is running the latest deployment and system clocks are synchronized.',
    expired: 'Retry the request; check clock skew between Cloudflare Pages and the Worker.',
    signature_invalid: 'Ensure PROXY_IP_HMAC_SECRET matches exactly between Cloudflare Pages and the Worker, and retry.',
  };

  if (isPagesProxyHop && isStrictEnvironment && isMutatingMethod(method) && !proxyVerification.ok) {
    const diagnosticCode = `proxy_${proxyVerification.reason}`;
    const errorMessage =
      proxyVerification.reason === 'secret_missing' || proxyVerification.reason === 'secret_too_short'
        ? 'The Pages proxy could not authenticate client IP metadata. Configure PROXY_IP_HMAC_SECRET in both Cloudflare runtimes.'
        : proxyVerification.reason === 'signature_invalid'
          ? 'The Pages proxy signature could not be verified. Confirm PROXY_IP_HMAC_SECRET matches in both Cloudflare runtimes.'
          : proxyVerification.reason === 'expired'
            ? 'The Pages proxy signature expired before reaching the Worker. Retry the request.'
            : 'The Pages proxy did not supply verifiable signed request metadata.';
    return jsonResponse(
      {
        error: errorMessage,
        code: 'PROXY_IP_VERIFICATION_UNAVAILABLE',
        diagnosticCode,
        layer: 'worker_proxy_verification',
        remediation: proxyFailureRemediation[proxyVerification.reason],
        requestId,
      },
      503,
      request,
      env,
      { noStore: true },
    );
  }
  const allowMemoryRateLimitFallback = !isStrictEnvironment;

  // Pages preview deployments have unique hostnames. The Pages Function rejects any
  // mutation whose browser Origin differs from its own request origin, then signs the
  // Pages hop. Only after verifying that signature may the Worker translate that
  // validated preview Origin to the canonical APP_PUBLIC_URL used by the CSRF allowlist.
  const canonicalAppOrigin = parseCanonicalAppOrigin(env.APP_PUBLIC_URL);
  if (
    isPagesProxyHop &&
    verifiedProxyIp &&
    isMutatingMethod(method) &&
    request.headers.has('origin') &&
    canonicalAppOrigin
  ) {
    const normalizedHeaders = new Headers(request.headers);
    normalizedHeaders.set('origin', canonicalAppOrigin);
    request = new Request(request, { headers: normalizedHeaders });
  }

  // CSRF / Origin validation on all state-changing routes
  const csrf = verifyCsrf(request, env, authSource);
  if (!csrf.ok) {
    const proxyNote =
      isPagesProxyHop && !proxyVerification.ok && csrf.code === 'WORKER_ORIGIN_NOT_ALLOWED'
        ? {
            diagnosticCode: `proxy_${proxyVerification.reason}`,
            remediation: proxyFailureRemediation[proxyVerification.reason],
          }
        : {};
    return jsonResponse(
      {
        error: csrf.error,
        code: csrf.code,
        layer: csrf.layer,
        remediation: csrf.remediation,
        ...proxyNote,
        requestId,
      },
      403,
      request,
      env,
      { noStore: true },
    );
  }

  // Distributed D1-backed rate limiting on auth, AI, and mutating routes (pair with WAF rules for edge absorption)
  const isAuthEndpoint =
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/register' ||
    pathname === '/api/auth/forgot-password' ||
    pathname === '/api/auth/reset-password' ||
    pathname === '/api/auth/request-email-verification' ||
    pathname === '/api/auth/verify-email' ||
    pathname === '/api/auth/change-password' ||
    pathname === '/api/auth/logout-all' ||
    pathname === '/api/auth/deactivate';
  const isAiEndpoint =
    pathname.startsWith('/api/ai/') ||
    pathname === '/api/academy/plan/generate' ||
    pathname === '/api/academy/mentor/ask';
  if (isAuthEndpoint && method === 'POST') {
    const rl = await checkDistributedRateLimit(env.DB, request, RATE_LIMIT_POLICIES.auth, Date.now(), trustedClientIp, allowMemoryRateLimitFallback);
    if (rl.unavailable) {
      return jsonResponse({ error: 'Distributed rate-limit storage is unavailable. Apply D1 migration 0032 before accepting mutations.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Too many authentication attempts. Please wait before trying again.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'retry-after': String(rl.retryAfterSeconds) } },
      );
    }
  } else if (isAiEndpoint && isMutatingMethod(method)) {
    const rl = await checkDistributedRateLimit(env.DB, request, RATE_LIMIT_POLICIES.ai, Date.now(), trustedClientIp, allowMemoryRateLimitFallback);
    if (rl.unavailable) {
      return jsonResponse({ error: 'Distributed rate-limit storage is unavailable. Apply D1 migration 0032 before accepting mutations.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Too many AI requests. Please wait before trying again.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'retry-after': String(rl.retryAfterSeconds) } },
      );
    }
  } else if (isMutatingMethod(method)) {
    const rl = await checkDistributedRateLimit(env.DB, request, RATE_LIMIT_POLICIES.mutation, Date.now(), trustedClientIp, allowMemoryRateLimitFallback);
    if (rl.unavailable) {
      return jsonResponse({ error: 'Distributed rate-limit storage is unavailable. Apply D1 migration 0032 before accepting mutations.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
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
      const clearCookie = authSource === 'cookie' && transport !== 'bearer'
        ? buildClearSessionCookie(env)
        : undefined;
      return {
        user: null,
        response: jsonResponse(
          {
            error: 'Sign in required for this action.',
            code: 'AUTH_REQUIRED',
            layer: 'worker_auth',
            remediation: 'Sign in to Draftwork and retry this request.',
            requestId,
          },
          401,
          request,
          env,
          {
            noStore: true,
            setCookie: clearCookie,
          },
        ),
      };
    }
    return { user, response: null };
  };

  // -------------------------------------------------------------------------
  // Health & Config
  // -------------------------------------------------------------------------
  // Minimal read-only readiness contract used by production smoke checks.
  // Keep this separate from the richer health/integration diagnostics below.
  if (pathname === '/api/health/ready' && method === 'GET') {
    const dbReady = await pingDatabase(env.DB);
    return jsonResponse(
      {
        status: dbReady ? 'ready' : 'degraded',
        db: dbReady,
        runtime: 'cloudflare-workers',
      },
      dbReady ? 200 : 503,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/health' && method === 'GET') {
    const d1Ok = await pingDatabase(env.DB);
    const [rateLimitEventsReady, personalizationReady] = await Promise.all([
      hasD1Table(env, 'rate_limit_events'),
      hasD1Table(env, 'user_personalization'),
    ]);
    const originConfig = evaluateOriginConfigReadiness(env);
    const academyAiDiagnostics = toPublicAiDiagnostics(resolveAiProviderConfig(env, 'academy'));
    return jsonResponse(
      {
        status: d1Ok ? 'ok' : 'degraded',
        runtime: 'cloudflare-workers',
        integrations: getIntegrationStatus(env),
        bindings: {
          d1: d1Ok,
          distributedRateLimitEvents: rateLimitEventsReady,
          userPersonalization: personalizationReady,
          signedProxyClientIp: originConfig.proxyHmacSecretConfigured,
          r2: false,
          kv: false,
          durableObjects: isRealtimeConfigured(env),
          turnstile: Boolean(env.TURNSTILE_SECRET_KEY),
          githubOAuth: getGithubOAuthStatus(env).oauthReady,
          emailDelivery: resolveEmailConfig(env).configured,
          emailProvider: resolveEmailConfig(env).provider,
        },
        configReadiness: {
          originConfig,
          academyAi: {
            configured: academyAiDiagnostics.configured,
            diagnosticCode: academyAiDiagnostics.diagnosticCode,
            provider: academyAiDiagnostics.provider,
            model: academyAiDiagnostics.model,
          },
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

  if (pathname === '/api/capabilities' && method === 'GET') {
    const emailCfg = resolveEmailConfig(env);
    const github = getGithubOAuthStatus(env);
    const aiStatus = getAiAssistantProviderStatus(env);
    const academyAiReady = resolveAiProviderConfig(env, 'academy').configured;
    const youtubeReady = Boolean(env.YOUTUBE_API_KEY);
    const payload: RuntimeCapabilitiesResponse = {
      runtime: 'cloudflare-workers',
      environment: normalizeEnvironment(env.ENVIRONMENT),
      capabilities: {
        corePlatform: { available: Boolean(env.DB), mode: env.DB ? 'live' : 'unconfigured' },
        academy: { available: Boolean(env.DB), mode: env.DB ? 'live' : 'unconfigured' },
        ecosystem: { available: Boolean(env.DB), mode: env.DB ? 'live' : 'unconfigured' },
        economy: { available: Boolean(env.DB), mode: env.DB ? 'live' : 'unconfigured' },
        gmailOAuth: {
          available: Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REDIRECT_URI),
          mode: env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REDIRECT_URI ? 'live' : 'unconfigured',
        },
        emailDelivery: {
          available: emailCfg.configured,
          mode: emailCfg.configured ? 'live' : 'unconfigured',
        },
        githubOAuth: {
          available: github.oauthReady,
          mode: github.oauthReady ? 'live' : 'unconfigured',
        },
        githubEcosystem: {
          available: Boolean(github.oauthReady && env.GITHUB_TOKEN_ENCRYPTION_KEY),
          mode: github.oauthReady && env.GITHUB_TOKEN_ENCRYPTION_KEY ? 'live' : 'unconfigured',
        },
        turnstile: {
          available: Boolean(env.TURNSTILE_SECRET_KEY),
          mode: env.TURNSTILE_SECRET_KEY ? 'live' : 'unconfigured',
        },
        aiAssistant: {
          available: aiStatus.configured,
          mode: aiStatus.configured ? 'live' : 'unconfigured',
        },
        academyAi: {
          available: academyAiReady,
          mode: academyAiReady ? 'live' : 'unconfigured',
        },
        youtubeSearch: {
          available: youtubeReady,
          mode: youtubeReady ? 'live' : 'unconfigured',
        },
        r2Storage: { available: false, mode: 'unconfigured', reason: 'R2 object storage binding is not enabled.' },
        cloudCompute: { available: false, mode: 'unconfigured', reason: 'Remote container compute provider is not configured.' },
        voiceChat: { available: false, mode: 'unconfigured', reason: 'Real-time voice transport provider is not configured.' },
        payments: { available: false, mode: 'unconfigured', reason: 'Real-money payment processing remains disabled until configured.' },
        realtime: (() => {
          const rt = getRealtimeStatus(env);
          return {
            available: rt.available,
            mode: rt.mode === 'durable-objects' ? 'live' : 'unconfigured',
            reason: rt.reason,
          };
        })(),
      },
    };
    return jsonResponse(payload, 200, request, env, { noStore: true });
  }

  // Compatibility route used by the Admin Control Center. Keep its values
  // display-friendly; the canonical /api/config/integrations response stays typed.
  if (pathname === '/api/integrations/health' && method === 'GET') {
    const status = getIntegrationStatus(env);
    const aiConfigured = getAiAssistantProviderStatus(env).configured;
    const emailGmailConfigured = Boolean(
      env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN && env.EMAIL_FROM_ADDRESS,
    );
    return jsonResponse({
      runtime: status.runtime,
      database: status.database,
      githubOAuth: status.githubOAuthConfigured ? 'configured' : 'not configured',
      githubWebhooks: env.GITHUB_WEBHOOK_SECRET ? 'configured' : 'not configured',
      turnstile: status.turnstileConfigured ? 'configured' : 'not configured',
      emailDelivery: status.emailDeliveryConfigured ? 'configured' : 'not configured',
      emailProvider: status.emailProvider || 'not configured',
      emailGmail: emailGmailConfigured ? 'configured' : 'not configured',
      emailResend: env.RESEND_API_KEY ? 'configured' : 'not configured',
      aiProvider: aiConfigured ? 'configured' : 'not configured',
      r2: status.r2Configured ? 'configured' : 'not configured',
      r2Storage: env.R2_BUCKET ? 'configured' : 'not configured',
      realtime: status.realtimeDurableObjects,
      discordWebhook: 'not configured',
      slackWebhook: 'not configured',
      calendarSync: 'not configured',
    }, 200, request, env, { noStore: true });
  }

  // Server-side Cloudflare Turnstile token verification endpoint (matches Express preview parity)
  if (pathname === '/api/turnstile/verify' && method === 'POST') {
    const secret = env.TURNSTILE_SECRET_KEY;
    if (!secret) {
      return jsonResponse(
        {
          configured: false,
          success: false,
          code: 'CAPABILITY_UNAVAILABLE',
          error: 'Turnstile secret key is not configured.',
        },
        503,
        request,
        env,
        { noStore: true },
      );
    }
    const body = await readJsonBody<{ token?: unknown }>(request);
    if (!body.ok) {
      return jsonResponse({ configured: true, success: false, error: body.error }, body.status, request, env, { noStore: true });
    }
    const token = typeof body.data?.token === 'string' ? body.data.token.trim() : '';
    if (!token || token.length > 4096) {
      return jsonResponse(
        { configured: true, success: false, error: 'Missing or invalid Turnstile verification token.' },
        400,
        request,
        env,
        { noStore: true },
      );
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
      return jsonResponse(
        {
          configured: true,
          success: Boolean(data.success),
          errorCodes: data['error-codes'] ?? [],
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch {
      return jsonResponse(
        { configured: true, success: false, error: 'Failed to reach Turnstile verification endpoint.' },
        502,
        request,
        env,
        { noStore: true },
      );
    } finally {
      clearTimeout(timeoutId);
    }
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
    await notifyRealtimeSessionRevoked(env, token);
    const setCookie = transport === 'bearer' ? undefined : buildClearSessionCookie(env);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/logout-all' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    await revokeAllSessions(env.DB, auth.user.id);
    await notifyRealtimeUserRevoked(env, auth.user.id);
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
    await notifyRealtimeUserRevoked(env, auth.user.id, token);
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
    await notifyRealtimeUserRevoked(env, auth.user.id);
    const setCookie = transport === 'bearer' ? undefined : buildClearSessionCookie(env);
    return jsonResponse(result, 200, request, env, { noStore: true, setCookie });
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = await resolveSessionUser(env.DB, token);
    const clearCookie = !user && authSource === 'cookie' && transport !== 'bearer'
      ? buildClearSessionCookie(env)
      : undefined;
    return jsonResponse({ user: user ? toPublicUser(user) : null }, 200, request, env, {
      noStore: true,
      setCookie: clearCookie,
    });
  }

  const realtimeResponse = await handleRealtimeHttpRoute(request, env, pathname, method, token, requireAuth);
  if (realtimeResponse) return realtimeResponse;

  const worldServersResponse = await handleWorldServersRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (worldServersResponse) return worldServersResponse;

  const emailResponse = await handleEmailWorkerRoute(request, env, pathname, method, requireAuth);
  if (emailResponse) return emailResponse;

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
    await notifyRealtimeMembershipChanged(env, project.slug, contributorMatch[1]);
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
    // Preserve an immutable revision snapshot before changing the current post.
    // This remains optional on baseline D1 databases where migration 0008 is pending.
    try {
      const latestRevision = await env.DB.prepare(
        'SELECT COALESCE(MAX(version_number), 0) AS max_version FROM community_post_revisions WHERE post_id = ?',
      ).bind(existing.id).first<{ max_version: number }>();
      const versionNumber = Number(latestRevision?.max_version ?? 0) + 1;
      await env.DB.prepare(
        'INSERT INTO community_post_revisions (id, post_id, editor_id, version_number, title, content, category, edit_summary, created_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        `cpr-${crypto.randomUUID()}`,
        existing.id,
        auth.user.id,
        versionNumber,
        existing.title,
        existing.content,
        existing.category,
        'Snapshot captured before edit',
        new Date().toISOString(),
      ).run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/no such table|no such column/i.test(message)) throw error;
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
  // Authenticated, D1-backed Nocturne personalization (isolated by user ID).
  if (pathname === '/api/users/me/personalization' &&
    (method === 'GET' || method === 'PATCH' || method === 'DELETE')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;

    try {
      if (method === 'GET') {
        const row = await env.DB.prepare(
          'SELECT preferences_json FROM user_personalization WHERE user_id = ?',
        ).bind(auth.user.id).first<{ preferences_json: string }>();
        return jsonResponse(
          { preferences: parsePersonalizationPrefs(row?.preferences_json) },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      if (method === 'DELETE') {
        await env.DB.prepare('DELETE FROM user_personalization WHERE user_id = ?')
          .bind(auth.user.id).run();
        return jsonResponse(
          { preferences: sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS) },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
        return jsonResponse({ error: 'Preferences must be a JSON object.' }, 400, request, env, { noStore: true });
      }

      const patch = sanitizePersonalizationPrefsPatch(body.data);
      const updatedAt = new Date().toISOString();
      const row = await env.DB.prepare(
        `INSERT INTO user_personalization (user_id, preferences_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           preferences_json = json_patch(
             CASE
               WHEN json_valid(user_personalization.preferences_json)
               THEN user_personalization.preferences_json
               ELSE '{}'
             END,
             excluded.preferences_json
           ),
           updated_at = excluded.updated_at
         RETURNING preferences_json`,
      ).bind(auth.user.id, JSON.stringify(patch), updatedAt)
        .first<{ preferences_json: string }>();
      const preferences = parsePersonalizationPrefs(row?.preferences_json);

      return jsonResponse({ preferences }, 200, request, env, { noStore: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/no such table|no such column/i.test(message)) {
        return jsonResponse({
          error: 'Account personalization requires D1 migration 0033_user_personalization.sql.',
          status: 'migration_pending',
          requiredMigration: '0033_user_personalization.sql',
        }, 501, request, env, { noStore: true });
      }
      throw error;
    }
  }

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
  if (userMatch && method === 'GET' && userMatch[0] !== 'search') {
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
  // GitHub OAuth account linking (production callback: /api/github/oauth/callback)
  // -------------------------------------------------------------------------
  const githubResponse = await handleGithubWorkerRoute(request, env, pathname, method, requireAuth);
  if (githubResponse) return githubResponse;

  const githubEcosystemResponse = await handleGithubEcosystemRoute(request, env, pathname, method, requireAuth);
  if (githubEcosystemResponse) return githubEcosystemResponse;

  // Legacy unimplemented path retained as explicit 501; official callback is /api/github/oauth/callback
  if (pathname === '/api/github/callback' && method === 'GET') {
    return jsonResponse(
      {
        error: 'Legacy callback path is not active. Use /api/github/oauth/callback.',
        status: 'not_implemented',
        callbackPath: '/api/github/oauth/callback',
      },
      501,
      request,
      env,
      { noStore: true },
    );
  }

  const academyResponse = await handleAcademyWorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (academyResponse) return academyResponse;

  const phase26Response = await handlePhase26WorkerRoute(request, env, pathname, method, requireAuth);
  if (phase26Response) return phase26Response;

  const v3Response = await handleV3WorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (v3Response) return v3Response;

  const v4Response = await handleV4WorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (v4Response) return v4Response;

  const networkResponse = await handleNetworkWorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (networkResponse) return networkResponse;

  const v6Response = await handleV6WorkerRoute(request, env, pathname, method, requireAuth);
  if (v6Response) return v6Response;

  const v7GamingResponse = await handleV7GamingWorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (v7GamingResponse) return v7GamingResponse;

  const v8NysorLobbyResponse = await handleV8NysorLobbyWorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (v8NysorLobbyResponse) return v8NysorLobbyResponse;

  const ecosystemResponse = await handleEcosystemWorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    () => resolveSessionUser(env.DB, token),
  );
  if (ecosystemResponse) return ecosystemResponse;

  const economyResponse = await handleEconomyWorkerRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
  );
  if (economyResponse) return economyResponse;

  const aiAssistantResponse = await handleAiAssistantWorkerRoute(request, env, pathname, method, requireAuth);
  if (aiAssistantResponse) return aiAssistantResponse;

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
