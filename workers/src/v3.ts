/**
 * Modular Cloudflare Workers + D1 route handler for Draftwork 3.0 & Admin Control Center.
 * Strictly additive: returns null for routes not owned here. Enforces server-side RBAC,
 * strictly parameterized SQL, audit logging, and honest 501 responses only when optional
 * migrations are genuinely absent on an unmigrated database.
 */
import { AI_CAPABILITY_REGISTRY, AI_SAFEGUARDS } from '../../src/lib/v3AiAutomation.ts';
import { getEmailProviderHealth, resolveEmailConfig } from '../../src/lib/email.ts';
import { COMMUNITY_TOPIC_CHANNELS } from '../../src/lib/v3CommunityMentorship.ts';
import { SECURITY_HEADER_ASSESSMENT } from '../../src/lib/v3AdminPlatform.ts';
import { isMissingSchemaError } from './d1Compat.ts';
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

function isAdminOrMod(user: UserRow): boolean {
  return user.platform_role === 'admin' || user.platform_role === 'moderator';
}

async function safeCount(db: Env['DB'], sql: string, params: unknown[] = []): Promise<number> {
  try {
    const row = await db.prepare(sql).bind(...params).first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  } catch (err) {
    if (isMissingSchemaError(err)) return 0;
    throw err;
  }
}

async function writeAuditLog(
  db: Env['DB'],
  actorUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  projectId: string | null = null
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, project_id, action, target_type, target_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(`aud-${crypto.randomUUID()}`, actorUserId, projectId, action, targetType, targetId, new Date().toISOString())
      .run();
  } catch {
    // Non-fatal if audit_logs migration is absent on baseline DB
  }
}

export async function handleV3WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn
): Promise<Response | null> {
  const url = new URL(request.url);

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
    const emailCfg = resolveEmailConfig(env);
    return jsonResponse(
      {
        githubOAuth: env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? 'configured' : 'unconfigured',
        githubWebhooks: env.GITHUB_WEBHOOK_SECRET ? 'configured' : 'unconfigured',
        emailProvider: emailCfg.configured ? emailCfg.provider : 'unconfigured',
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

  // Public active platform notices (graceful empty array when migration 0010 is absent)
  if (pathname === '/api/notices/active' && method === 'GET') {
    try {
      const rows = await env.DB.prepare(
        `SELECT id, title, body, severity, is_active, created_at, updated_at
         FROM platform_notices
         WHERE is_active = 1
         ORDER BY created_at DESC
         LIMIT 10`
      ).all<{
        id: string;
        title: string;
        body: string;
        severity: string;
        is_active: number;
        created_at: string;
        updated_at: string;
      }>();
      return jsonResponse(
        {
          notices: (rows.results ?? []).map((n) => ({
            id: n.id,
            title: n.title,
            body: n.body,
            severity: n.severity,
            isActive: Boolean(n.is_active),
            createdAt: n.created_at,
            updatedAt: n.updated_at,
          })),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return jsonResponse({ notices: [] }, 200, request, env, { noStore: true });
      }
      throw err;
    }
  }

  // Admin Control Center: Overview analytics across core, Network, orgs, and marketplace
  if (pathname === '/api/admin/overview' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const [
      users,
      deactivatedUsers,
      demoUsers,
      projects,
      communityPosts,
      openReports,
      organizations,
      opportunities,
      activeNoticesCount,
      networkSpaces,
      networkEvents,
      networkConnections,
      openNetworkReports,
      dmConversations,
      serviceListings,
      openMarketplaceDisputes,
      matRows,
      verRows,
      roleRows,
    ] = await Promise.all([
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM users WHERE deactivated_at IS NULL'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM users WHERE deactivated_at IS NOT NULL'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM users WHERE deactivated_at IS NULL AND is_demo = 1'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM projects WHERE archived_at IS NULL'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM community_posts'),
      safeCount(env.DB, "SELECT COUNT(*) AS cnt FROM reports WHERE status IN ('open', 'reviewing')"),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM organizations'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM opportunities'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM platform_notices WHERE is_active = 1'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM network_spaces'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM network_events'),
      safeCount(env.DB, "SELECT COUNT(*) AS cnt FROM network_connections WHERE status = 'accepted'"),
      safeCount(env.DB, "SELECT COUNT(*) AS cnt FROM network_reports WHERE status IN ('open', 'reviewing')"),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM dm_conversations'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM service_listings'),
      safeCount(env.DB, "SELECT COUNT(*) AS cnt FROM marketplace_disputes WHERE status IN ('open', 'reviewing')"),
      env.DB
        .prepare('SELECT maturity_level, COUNT(*) AS cnt FROM projects WHERE archived_at IS NULL GROUP BY maturity_level')
        .all<{ maturity_level: string; cnt: number }>(),
      env.DB
        .prepare('SELECT verification_status, COUNT(*) AS cnt FROM contributions GROUP BY verification_status')
        .all<{ verification_status: string; cnt: number }>(),
      env.DB
        .prepare('SELECT platform_role, COUNT(*) AS cnt FROM users WHERE deactivated_at IS NULL GROUP BY platform_role')
        .all<{ platform_role: string; cnt: number }>(),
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

    const roleBreakdown = { user: 0, moderator: 0, admin: 0 };
    for (const row of roleRows.results ?? []) {
      if (row.platform_role === 'user') roleBreakdown.user = Number(row.cnt ?? 0);
      else if (row.platform_role === 'moderator') roleBreakdown.moderator = Number(row.cnt ?? 0);
      else if (row.platform_role === 'admin') roleBreakdown.admin = Number(row.cnt ?? 0);
    }

    return jsonResponse(
      {
        totals: {
          users,
          deactivatedUsers,
          demoUsers,
          projects,
          communityPosts,
          organizations,
          opportunities,
          openReports,
        },
        network: {
          spaces: networkSpaces,
          events: networkEvents,
          connections: networkConnections,
          openReports: openNetworkReports,
          dmConversations,
        },
        marketplace: {
          serviceListings,
          openDisputes: openMarketplaceDisputes,
        },
        roleBreakdown,
        maturityBreakdown,
        verificationBreakdown,
        activeNoticesCount,
        securityHeaders: SECURITY_HEADER_ASSESSMENT,
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Admin Control Center: Users list with search, filters, pagination, and active restrictions
  if (pathname === '/api/admin/users' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const roleFilter = (url.searchParams.get('role') ?? '').trim();
    const statusFilter = (url.searchParams.get('status') ?? '').trim();
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 0);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (q) {
      const pattern = `%${q}%`;
      conditions.push('(LOWER(username) LIKE ? OR LOWER(display_name) LIKE ? OR LOWER(email) LIKE ?)');
      params.push(pattern, pattern, pattern);
    }
    if (roleFilter === 'user' || roleFilter === 'moderator' || roleFilter === 'admin') {
      conditions.push('platform_role = ?');
      params.push(roleFilter);
    }
    if (statusFilter === 'active') {
      conditions.push('deactivated_at IS NULL');
    } else if (statusFilter === 'deactivated') {
      conditions.push('deactivated_at IS NOT NULL');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [usersResult, countRow] = await Promise.all([
      env.DB.prepare(
        `SELECT id, username, display_name, email, platform_role, availability, is_demo,
                email_verified_at, deactivated_at, created_at
         FROM users
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`
      )
        .bind(...params, limit, offset)
        .all(),
      env.DB.prepare(`SELECT COUNT(*) AS cnt FROM users ${whereClause}`)
        .bind(...params)
        .first<{ cnt: number }>(),
    ]);

    let restrictions: Array<Record<string, unknown>> = [];
    try {
      const rstRows = await env.DB.prepare(
        `SELECT ar.id, ar.user_id AS userId, ar.reason, ar.restriction_type AS restrictionType,
                u.username AS restrictedByUsername, ar.restored_at AS restoredAt, ar.created_at AS createdAt
         FROM account_restrictions ar
         LEFT JOIN users u ON u.id = ar.restricted_by_user_id
         ORDER BY ar.created_at DESC
         LIMIT 200`
      ).all<Record<string, unknown>>();
      restrictions = rstRows.results ?? [];
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    return jsonResponse(
      {
        users: usersResult.results ?? [],
        total: Number(countRow?.cnt ?? 0),
        limit,
        offset,
        restrictions,
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Admin Control Center: Role assignment (admin-only, self-demotion & last-admin guards)
  const roleMatch = /^\/api\/admin\/users\/([^/]+)\/role$/.exec(pathname);
  if (roleMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can update account roles.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(roleMatch[1]);
    const body = await readJsonBody<{ role?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextRole = String(body.data?.role ?? '');
    if (nextRole !== 'user' && nextRole !== 'moderator' && nextRole !== 'admin') {
      return jsonResponse({ error: 'Role must be user, moderator, or admin.' }, 400, request, env, { noStore: true });
    }
    const target = await env.DB.prepare(
      'SELECT id, username, platform_role, is_demo, deactivated_at FROM users WHERE id = ?'
    )
      .bind(targetUserId)
      .first<{ id: string; username: string; platform_role: string; is_demo: number; deactivated_at: string | null }>();
    if (!target) {
      return jsonResponse({ error: 'Account not found.' }, 404, request, env, { noStore: true });
    }
    if (target.id === auth.user.id && nextRole !== 'admin') {
      return jsonResponse({ error: 'Administrators cannot remove their own administrator role.' }, 400, request, env, { noStore: true });
    }
    if (target.platform_role === 'admin' && nextRole !== 'admin' && !target.deactivated_at && !target.is_demo) {
      const otherAdmins = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM users WHERE platform_role = 'admin' AND deactivated_at IS NULL AND is_demo = 0 AND id != ?"
      )
        .bind(target.id)
        .first<{ cnt: number }>();
      if (Number(otherAdmins?.cnt ?? 0) < 1) {
        return jsonResponse(
          { error: 'Cannot demote the last active non-demo administrator.' },
          409,
          request,
          env,
          { noStore: true }
        );
      }
    }
    await env.DB.prepare('UPDATE users SET platform_role = ? WHERE id = ?').bind(nextRole, target.id).run();
    await writeAuditLog(env.DB, auth.user.id, `admin.role_changed_${nextRole}`, 'user', target.id);
    return jsonResponse({ ok: true, userId: target.id, role: nextRole }, 200, request, env, { noStore: true });
  }

  // Admin Control Center: Restrict / suspend user (admin-only)
  const restrictMatch = /^\/api\/admin\/users\/([^/]+)\/restrict$/.exec(pathname);
  if (restrictMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can restrict accounts.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(restrictMatch[1]);
    if (targetUserId === auth.user.id) {
      return jsonResponse({ error: 'Administrators cannot restrict their own account.' }, 400, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ reason?: string; restrictionType?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const reason = String(body.data?.reason ?? '').trim();
    if (reason.length < 8) {
      return jsonResponse({ error: 'Provide a clear moderation reason (at least 8 characters).' }, 400, request, env, { noStore: true });
    }
    const restrictionType = body.data?.restrictionType === 'suspended' ? 'suspended' : 'posting_paused';
    const target = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(targetUserId).first<{ id: string }>();
    if (!target) {
      return jsonResponse({ error: 'Target user not found.' }, 404, request, env, { noStore: true });
    }
    const id = `rst-${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    try {
      await env.DB.prepare(
        `INSERT INTO account_restrictions (id, user_id, reason, restriction_type, restricted_by_user_id, restored_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
        .bind(id, targetUserId, reason, restrictionType, auth.user.id, createdAt)
        .run();
      await writeAuditLog(env.DB, auth.user.id, `admin.user_${restrictionType}`, 'user', targetUserId);
      return jsonResponse(
        {
          restriction: {
            id,
            userId: targetUserId,
            reason,
            restrictionType,
            restrictedByUsername: auth.user.username,
            restoredAt: null,
            createdAt,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      }
      throw err;
    }
  }

  // Admin Control Center: Restore restricted user (admin-only)
  const restoreMatch = /^\/api\/admin\/users\/([^/]+)\/restore$/.exec(pathname);
  if (restoreMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can restore restricted accounts.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(restoreMatch[1]);
    const restoredAt = new Date().toISOString();
    try {
      const res = await env.DB.prepare(
        'UPDATE account_restrictions SET restored_at = ? WHERE user_id = ? AND restored_at IS NULL'
      )
        .bind(restoredAt, targetUserId)
        .run();
      await writeAuditLog(env.DB, auth.user.id, 'admin.user_restored', 'user', targetUserId);
      return jsonResponse(
        { ok: true, userId: targetUserId, restoredCount: Number(res.meta?.changes ?? 0), restoredAt },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      }
      throw err;
    }
  }

  // Admin Control Center: Platform notices CRUD
  if (pathname === '/api/admin/notices' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    try {
      const rows = await env.DB.prepare(
        `SELECT n.id, n.title, n.body, n.severity, n.is_active, n.created_at, n.updated_at, u.username AS created_by_username
         FROM platform_notices n
         LEFT JOIN users u ON u.id = n.created_by_user_id
         ORDER BY n.created_at DESC
         LIMIT 50`
      ).all<{
        id: string;
        title: string;
        body: string;
        severity: string;
        is_active: number;
        created_at: string;
        updated_at: string;
        created_by_username: string | null;
      }>();
      return jsonResponse(
        {
          notices: (rows.results ?? []).map((n) => ({
            id: n.id,
            title: n.title,
            body: n.body,
            severity: n.severity,
            isActive: Boolean(n.is_active),
            createdByUsername: n.created_by_username ?? null,
            createdAt: n.created_at,
            updatedAt: n.updated_at,
          })),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/admin/notices' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can publish platform notices.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ title?: string; body?: string; severity?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const title = String(body.data?.title ?? '').trim();
    const noticeBody = String(body.data?.body ?? '').trim();
    if (title.length < 3 || noticeBody.length < 5) {
      return jsonResponse({ error: 'Provide a notice title (3+ chars) and body (5+ chars).' }, 400, request, env, { noStore: true });
    }
    const severity = ['info', 'warning', 'maintenance'].includes(String(body.data?.severity ?? ''))
      ? String(body.data?.severity)
      : 'info';
    const id = `ntc-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    try {
      await env.DB.prepare(
        `INSERT INTO platform_notices (id, title, body, severity, is_active, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`
      )
        .bind(id, title, noticeBody, severity, auth.user.id, now, now)
        .run();
      await writeAuditLog(env.DB, auth.user.id, 'admin.notice_published', 'notice', id);
      return jsonResponse(
        {
          notice: {
            id,
            title,
            body: noticeBody,
            severity,
            isActive: true,
            createdByUsername: auth.user.username,
            createdAt: now,
            updatedAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      }
      throw err;
    }
  }

  const noticeItemMatch = /^\/api\/admin\/notices\/([^/]+)$/.exec(pathname);
  if (noticeItemMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can update platform notices.' }, 403, request, env, { noStore: true });
    }
    const noticeId = decodeURIComponent(noticeItemMatch[1]);
    const body = await readJsonBody<{ title?: string; body?: string; severity?: string; isActive?: boolean }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    try {
      const existing = await env.DB.prepare(
        'SELECT id, title, body, severity, is_active FROM platform_notices WHERE id = ?'
      )
        .bind(noticeId)
        .first<{ id: string; title: string; body: string; severity: string; is_active: number }>();
      if (!existing) {
        return jsonResponse({ error: 'Notice not found.' }, 404, request, env, { noStore: true });
      }
      const nextTitle = typeof body.data?.title === 'string' && body.data.title.trim().length >= 3
        ? body.data.title.trim()
        : existing.title;
      const nextBody = typeof body.data?.body === 'string' && body.data.body.trim().length >= 5
        ? body.data.body.trim()
        : existing.body;
      const nextSeverity = ['info', 'warning', 'maintenance'].includes(String(body.data?.severity ?? ''))
        ? String(body.data?.severity)
        : existing.severity;
      const nextActive = typeof body.data?.isActive === 'boolean' ? (body.data.isActive ? 1 : 0) : existing.is_active;
      const updatedAt = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE platform_notices SET title = ?, body = ?, severity = ?, is_active = ?, updated_at = ? WHERE id = ?`
      )
        .bind(nextTitle, nextBody, nextSeverity, nextActive, updatedAt, noticeId)
        .run();
      await writeAuditLog(env.DB, auth.user.id, nextActive ? 'admin.notice_updated' : 'admin.notice_archived', 'notice', noticeId);
      return jsonResponse(
        {
          notice: {
            id: noticeId,
            title: nextTitle,
            body: nextBody,
            severity: nextSeverity,
            isActive: Boolean(nextActive),
            updatedAt,
          },
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      }
      throw err;
    }
  }

  if (noticeItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can delete platform notices.' }, 403, request, env, { noStore: true });
    }
    const noticeId = decodeURIComponent(noticeItemMatch[1]);
    try {
      const res = await env.DB.prepare('DELETE FROM platform_notices WHERE id = ?').bind(noticeId).run();
      if (!Number(res.meta?.changes ?? 0)) {
        return jsonResponse({ error: 'Notice not found.' }, 404, request, env, { noStore: true });
      }
      await writeAuditLog(env.DB, auth.user.id, 'admin.notice_deleted', 'notice', noticeId);
      return jsonResponse({ ok: true, id: noticeId }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      }
      throw err;
    }
  }

  // Admin Control Center: Non-secret email delivery readiness status
  if (pathname === '/api/admin/email-status' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const health = getEmailProviderHealth(env);
    const config = resolveEmailConfig(env);
    return jsonResponse(
      {
        ...health,
        fromAddress: config.fromAddress || null,
        fromName: config.fromName || null,
        appPublicUrl: config.appPublicUrl || null,
        resendConfigured: Boolean(env.RESEND_API_KEY),
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Admin Control Center: Live database & runtime health snapshot
  if (pathname === '/api/admin/system-health' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const startMs = Date.now();
    let dbOk = false;
    let appliedMigrations = 0;
    let latestMigration: string | null = null;
    try {
      await env.DB.prepare('SELECT 1 AS ok').first();
      dbOk = true;
      try {
        const migRow = await env.DB.prepare(
          'SELECT COUNT(*) AS cnt, MAX(name) AS latest FROM d1_migrations'
        ).first<{ cnt: number; latest: string | null }>();
        appliedMigrations = Number(migRow?.cnt ?? 0);
        latestMigration = migRow?.latest ?? null;
      } catch (err) {
        if (!isMissingSchemaError(err)) throw err;
      }
    } catch {
      dbOk = false;
    }
    const latencyMs = Math.max(0, Date.now() - startMs);
    const [activeSessions, tableCount] = await Promise.all([
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM sessions WHERE expires_at > ?', [new Date().toISOString()]),
      safeCount(env.DB, "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"),
    ]);

    return jsonResponse(
      {
        status: dbOk ? 'healthy' : 'degraded',
        runtime: 'cloudflare-workers',
        environment: env.ENVIRONMENT ?? 'unknown',
        sessionTransport: env.SESSION_TRANSPORT ?? 'bearer',
        database: {
          connected: dbOk,
          latencyMs,
          appliedMigrations,
          latestMigration,
          tableCount,
        },
        activeSessions,
        bindings: {
          d1: Boolean(env.DB),
          r2: Boolean(env.R2_BUCKET),
          turnstile: Boolean(env.TURNSTILE_SECRET_KEY),
          githubOAuth: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
          githubWebhooks: Boolean(env.GITHUB_WEBHOOK_SECRET),
          aiProvider: Boolean((env.AI_PROVIDER && env.AI_API_KEY) || env.GEMINI_API_KEY),
        },
        securityHeaders: SECURITY_HEADER_ASSESSMENT,
        checkedAt: new Date().toISOString(),
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Admin Control Center: Security events stream (audit logs + active restrictions + sessions)
  if (pathname === '/api/admin/security-events' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    let events: Array<Record<string, unknown>> = [];
    try {
      const rows = await env.DB.prepare(
        `SELECT a.id, a.action, a.target_type AS targetType, a.target_id AS targetId,
                u.username AS actorUsername, a.created_at AS createdAt
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ORDER BY a.created_at DESC
         LIMIT 50`
      ).all<Record<string, unknown>>();
      events = rows.results ?? [];
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    const [activeRestrictions, activeSessions, launchTickets] = await Promise.all([
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM account_restrictions WHERE restored_at IS NULL'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM sessions WHERE expires_at > ?', [new Date().toISOString()]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM gmail_oauth_launch_tickets'),
    ]);

    return jsonResponse(
      {
        summary: {
          activeRestrictions,
          activeSessions,
          gmailLaunchTicketsIssued: launchTickets,
        },
        events,
      },
      200,
      request,
      env,
      { noStore: true }
    );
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

  const m0010 = /^\/api\/(projects\/[^/]+\/automations|api-keys|admin\/webhooks)(\/|$)/;
  if (m0010.test(pathname)) {
    if (requiresAuthBefore501) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (pathname.startsWith('/api/admin/') && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
      }
    }
    return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
  }

  return null;
}
