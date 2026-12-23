/**
 * Modular Cloudflare Workers + D1 route handler for Draftwork 3.0 (Workstreams 1–8).
 * Strictly additive: returns null for routes not owned here. Enforces server-side RBAC,
 * never fabricates AI responses or external provider data, and returns honest 501 responses
 * when migrations 0008–0010 or provider secrets are not yet configured.
 */
import { AI_CAPABILITY_REGISTRY, AI_SAFEGUARDS } from '../../src/lib/v3AiAutomation.ts';
import { resolveEmailConfig } from '../../src/lib/email.ts';
import { COMMUNITY_TOPIC_CHANNELS } from '../../src/lib/v3CommunityMentorship.ts';
import { SECURITY_HEADER_ASSESSMENT } from '../../src/lib/v3AdminPlatform.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function pendingV3Migration(request: Request, env: Env, migration: string): Response {
  return jsonResponse(
    {
      error: `This Draftwork 3.0 feature requires additive D1 migration ${migration}, which is awaiting production approval.`,
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true }
  );
}

export async function handleV3WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn
): Promise<Response | null> {
  // Public stateless metadata & readiness
  if (pathname === '/api/community/topics' && method === 'GET') {
    return jsonResponse({ topics: COMMUNITY_TOPIC_CHANNELS }, 200, request, env);
  }

  if (pathname === '/api/ai/status' && method === 'GET') {
    const hasCustom = Boolean(env.AI_PROVIDER && env.AI_API_KEY);
    const hasGemini = Boolean(env.GEMINI_API_KEY);
    const configured = hasCustom || hasGemini;
    return jsonResponse(
      {
        configured,
        provider: hasCustom ? env.AI_PROVIDER : hasGemini ? 'gemini' : null,
        model: hasCustom ? env.AI_MODEL ?? 'configured-server-default' : hasGemini ? env.AI_MODEL ?? 'gemini-helium' : null,
        capabilitiesCount: AI_CAPABILITY_REGISTRY.length,
        safeguards: AI_SAFEGUARDS,
        message: configured
          ? 'Server-side AI provider credentials detected. Live execution adapter runs on the Node/Express server.'
          : 'AI provider is not configured on this Worker. Set GEMINI_API_KEY or AI_PROVIDER and AI_API_KEY via wrangler secret put. No outputs are fabricated.',
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  if (pathname === '/api/ai/tasks' && method === 'GET') {
    return jsonResponse({ capabilities: AI_CAPABILITY_REGISTRY, safeguards: AI_SAFEGUARDS }, 200, request, env);
  }

  if (pathname === '/api/ai/execute' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ taskId?: string; includePrivateContext?: boolean; authorizedByUser?: boolean }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const spec = AI_CAPABILITY_REGISTRY.find((c) => c.id === String(body.data?.taskId ?? ''));
    if (!spec) return jsonResponse({ error: 'Unknown AI capability.' }, 400, request, env);
    if (spec.requiresProjectContext && body.data?.includePrivateContext && !body.data?.authorizedByUser) {
      return jsonResponse({ error: 'Explicit user authorization is required for private project context.' }, 403, request, env);
    }
    return jsonResponse(
      {
        configured: Boolean(env.AI_PROVIDER && env.AI_API_KEY),
        status: 'unconfigured',
        taskId: spec.id,
        error: 'No live AI provider adapter is enabled on this Worker. Draftwork does not fabricate AI outputs.',
      },
      501,
      request,
      env,
      { noStore: true }
    );
  }

  if (pathname === '/api/integrations/health' && method === 'GET') {
    return jsonResponse(
      {
        githubOAuth: env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? 'configured' : 'unconfigured',
        githubWebhooks: env.GITHUB_WEBHOOK_SECRET ? 'configured' : 'unconfigured',
        emailProvider: resolveEmailConfig(env).configured ? resolveEmailConfig(env).provider : 'unconfigured',
        emailGmail:
          env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN && env.EMAIL_FROM_ADDRESS
            ? 'configured'
            : 'unconfigured',
        emailResend: env.RESEND_API_KEY ? 'configured' : 'unconfigured',
        turnstile: env.TURNSTILE_SECRET_KEY ? 'configured' : 'unconfigured',
        aiProvider: (env.AI_PROVIDER && env.AI_API_KEY) || env.GEMINI_API_KEY ? 'configured' : 'unconfigured',
        r2Storage: env.R2_BUCKET ? 'configured' : 'unconfigured',
        discordWebhook: 'unconfigured',
        slackWebhook: 'unconfigured',
        calendarSync: 'unconfigured',
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  if (pathname === '/api/health/ready' && method === 'GET') {
    return jsonResponse(
      {
        status: 'ready',
        timestamp: new Date().toISOString(),
        runtime: 'cloudflare-workers',
        securityHeaders: SECURITY_HEADER_ASSESSMENT,
      },
      200,
      request,
      env
    );
  }

  // Protected Admin overview using existing verified baseline D1 tables (`0001`–`0004`)
  if (pathname === '/api/admin/overview' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const [u, p, c, r, matRows, verRows] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM users WHERE deactivated_at IS NULL').first<{ cnt: number }>(),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE archived_at IS NULL').first<{ cnt: number }>(),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM community_posts').first<{ cnt: number }>(),
      env.DB.prepare("SELECT COUNT(*) AS cnt FROM reports WHERE status IN ('open', 'reviewing')").first<{ cnt: number }>(),
      env.DB.prepare('SELECT maturity_level, COUNT(*) AS cnt FROM projects WHERE archived_at IS NULL GROUP BY maturity_level').all<{ maturity_level: string; cnt: number }>(),
      env.DB.prepare('SELECT verification_status, COUNT(*) AS cnt FROM contributions GROUP BY verification_status').all<{ verification_status: string; cnt: number }>(),
    ]);
    const maturityBreakdown = { idea: 0, active: 0, established: 0 };
    for (const row of matRows.results ?? []) {
      if (row.maturity_level === 'idea') maturityBreakdown.idea = Number(row.cnt ?? 0);
      else if (row.maturity_level === 'active') maturityBreakdown.active = Number(row.cnt ?? 0);
      else if (row.maturity_level === 'established') maturityBreakdown.established = Number(row.cnt ?? 0);
    }
    const verificationBreakdown = { maintainerApproved: 0, automaticallyVerified: 0, selfReported: 0 };
    for (const row of verRows.results ?? []) {
      if (row.verification_status === 'maintainer_approved') verificationBreakdown.maintainerApproved = Number(row.cnt ?? 0);
      else if (row.verification_status === 'automatically_verified') verificationBreakdown.automaticallyVerified = Number(row.cnt ?? 0);
      else if (row.verification_status === 'self_reported') verificationBreakdown.selfReported = Number(row.cnt ?? 0);
    }
    return jsonResponse(
      {
        totals: {
          users: u?.cnt ?? 0,
          projects: p?.cnt ?? 0,
          communityPosts: c?.cnt ?? 0,
          organizations: 0,
          opportunities: 0,
          openReports: r?.cnt ?? 0,
        },
        maturityBreakdown,
        verificationBreakdown,
        activeNoticesCount: 0,
        securityHeaders: SECURITY_HEADER_ASSESSMENT,
        note: 'Core totals, maturity, and verification counts queried directly from baseline D1; organizations/opportunities require approved migration 0009.',
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  if (pathname === '/api/admin/users' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const users = await env.DB.prepare(
      'SELECT id, username, display_name, platform_role, availability, is_demo, created_at FROM users WHERE deactivated_at IS NULL ORDER BY created_at DESC LIMIT 50'
    ).all();
    return jsonResponse({ users: users.results, restrictions: [] }, 200, request, env, { noStore: true });
  }

  // Remaining additive Draftwork 3.0 routes enforce auth on private/mutating requests before reporting pending migrations
  const requiresAuthBefore501 =
    method !== 'GET' ||
    /^\/api\/(community\/(topics\/subscriptions|bookmarks)|mentorship\/(profile|requests|plans)|talent\/|api-keys|projects\/[^/]+\/automations|admin\/|opportunities\/(mine|applications\/mine))/.test(
      pathname
    );

  const m0008 = /^\/api\/(community\/(topics\/subscriptions|bookmarks|accepted-answers|reputation\/|[^/]+\/(bookmark|accept-answer|revisions|related))|mentorship(\/|$))/;
  if (m0008.test(pathname)) {
    if (requiresAuthBefore501) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
    }
    return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
  }

  const m0009 = /^\/api\/(organizations|opportunities|talent)(\/|$)/;
  if (m0009.test(pathname)) {
    if (requiresAuthBefore501) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
    }
    return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
  }

  const m0010 = /^\/api\/(projects\/[^/]+\/automations|api-keys|notices\/active|admin\/(notices|webhooks|users\/[^/]+\/restrict))(\/|$)/;
  if (m0010.test(pathname)) {
    if (requiresAuthBefore501 && pathname !== '/api/notices/active') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (pathname.startsWith('/api/admin/') && auth.user.platform_role !== 'admin' && auth.user.platform_role !== 'moderator') {
        return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
      }
    }
    return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
  }

  return null;
}
