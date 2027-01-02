/**
 * Modular Cloudflare Workers + D1 route handler for Draftwork 3.0 & Admin Control Center.
 * Strictly additive: returns null for routes not owned here. Enforces server-side RBAC,
 * strictly parameterized SQL, audit logging, and honest 501 responses only when optional
 * migrations are genuinely absent on an unmigrated database.
 */
import { AI_CAPABILITY_REGISTRY, AI_SAFEGUARDS, ALLOWED_API_KEY_SCOPES, simulateAutomationDryRun } from '../../src/lib/v3AiAutomation.ts';
import { getEmailProviderHealth, isValidEmailAddress, resolveEmailConfig, sendEmailWithRetry } from '../../src/lib/email.ts';
import { COMMUNITY_TOPIC_CHANNELS, buildReputationBreakdown, computeLearningPlanProgress, rankRelatedPosts } from '../../src/lib/v3CommunityMentorship.ts';
import { canTransitionOpportunityStatus, explainTalentMatch, type OpportunityStatus } from '../../src/lib/v3OrgsOpportunities.ts';
import { SECURITY_HEADER_ASSESSMENT } from '../../src/lib/v3AdminPlatform.ts';
import { isSafeHttpUrl } from '../../src/lib/validation.ts';
import { bytesToBase64Url, sha256Hex } from './crypto.ts';
import { getAiAssistantProviderStatus } from './aiAssistant.ts';
import { isMissingSchemaError, isUniqueConstraintError } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type OptionalUserFn = () => Promise<UserRow | null>;

function parseStringArrayJson(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function slugifyOrgName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || `org-${Date.now()}`;
}

function canManageOrgRole(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

const VALID_ORG_TYPES = new Set(['research_group', 'student_org', 'open_source', 'startup', 'engineering_team']);
const VALID_COMP_TYPES = new Set(['paid', 'stipend', 'equity', 'unpaid_open_source', 'academic_credit']);
const VALID_ROLE_MODES = new Set(['mentor', 'learner', 'both']);
const VALID_AVAILABILITY = new Set(['open', 'limited', 'paused']);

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

const adminEmailTestBuckets = new Map<string, number[]>();
const ADMIN_EMAIL_TEST_LIMIT = 3;
const ADMIN_EMAIL_TEST_WINDOW_MS = 60 * 60 * 1000;

function checkAdminEmailTestRateLimit(adminId: string): boolean {
  const now = Date.now();
  const cutoff = now - ADMIN_EMAIL_TEST_WINDOW_MS;
  const current = (adminEmailTestBuckets.get(adminId) ?? []).filter((ts) => ts > cutoff);
  if (current.length >= ADMIN_EMAIL_TEST_LIMIT) {
    adminEmailTestBuckets.set(adminId, current);
    return false;
  }
  current.push(now);
  if (adminEmailTestBuckets.size > 200) {
    const oldest = adminEmailTestBuckets.keys().next().value;
    if (oldest !== undefined) adminEmailTestBuckets.delete(oldest);
  }
  adminEmailTestBuckets.set(adminId, current);
  return true;
}

async function writeAuditLog(
  db: Env['DB'],
  actorUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  projectId: string | null = null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, project_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        `aud-${crypto.randomUUID()}`,
        actorUserId,
        projectId,
        action,
        targetType,
        targetId,
        JSON.stringify(metadata),
        new Date().toISOString()
      )
      .run();
  } catch {
    // Non-fatal if audit_logs migration is absent on baseline DB
  }
}

async function countOtherActiveRealAdmins(db: Env['DB'], excludeUserId: string): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM users WHERE platform_role = 'admin' AND deactivated_at IS NULL AND is_demo = 0 AND id != ?"
    )
    .bind(excludeUserId)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function handleV3WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser?: OptionalUserFn
): Promise<Response | null> {
  const url = new URL(request.url);

  // Public stateless metadata & readiness
  if (pathname === '/api/community/topics' && method === 'GET') {
    return jsonResponse({ topics: COMMUNITY_TOPIC_CHANNELS }, 200, request, env);
  }

  if (pathname === '/api/ai/status' && method === 'GET') {
    const ai = getAiAssistantProviderStatus(env);
    return jsonResponse(
      {
        configured: ai.configured,
        provider: ai.provider,
        model: ai.model,
        capabilitiesCount: AI_CAPABILITY_REGISTRY.length,
        safeguards: AI_SAFEGUARDS,
        message: ai.configured
          ? 'Server-side AI provider credentials detected. Live execution is handled by the Cloudflare Worker adapter; generated output remains a draft for human review.'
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
    // The live, configured Worker provider adapter is registered after this
    // legacy V3 route. Returning null hands execution to that implementation.
    return null;
  }

  if (pathname === '/api/health/ready' && method === 'GET') {
    let dbOk = false;
    try {
      const row = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
      dbOk = Boolean(row && row.ok === 1);
    } catch {
      dbOk = false;
    }
    return jsonResponse(
      {
        status: dbOk ? 'ready' : 'degraded',
        db: dbOk,
        timestamp: new Date().toISOString(),
        runtime: 'cloudflare-workers',
        securityHeaders: SECURITY_HEADER_ASSESSMENT,
      },
      dbOk ? 200 : 503,
      request,
      env,
      { noStore: true }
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
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const since24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
    const since7dIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
    const since30dIso = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();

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
      usersLast7d,
      usersLast30d,
      activeSessions,
      activeUsers24h,
      activeUsers7d,
      mentorshipRequests,
      totalContributions,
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
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?', [since7dIso]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?', [since30dIso]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM sessions WHERE expires_at > ?', [nowIso]),
      safeCount(env.DB, 'SELECT COUNT(DISTINCT user_id) AS cnt FROM sessions WHERE expires_at > ? AND last_seen_at >= ?', [nowIso, since24hIso]),
      safeCount(env.DB, 'SELECT COUNT(DISTINCT user_id) AS cnt FROM sessions WHERE expires_at > ? AND last_seen_at >= ?', [nowIso, since7dIso]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM mentorship_requests'),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM contributions'),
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

    let recentAdminActions: Array<Record<string, unknown>> = [];
    try {
      const recentRows = await env.DB.prepare(
        `SELECT a.id, a.action, a.target_type AS targetType, a.target_id AS targetId,
                u.username AS actorUsername, a.created_at AS createdAt
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE a.action LIKE 'admin.%' OR a.action LIKE 'network_report_%'
         ORDER BY a.created_at DESC
         LIMIT 8`
      ).all<Record<string, unknown>>();
      recentAdminActions = recentRows.results ?? [];
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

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
        growth: {
          usersLast7d,
          usersLast30d,
          activeUsers24h,
          activeUsers7d,
          activeSessions,
        },
        engagement: {
          mentorshipRequests,
          totalContributions,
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
        recentAdminActions,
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

  // Admin Control Center: Detailed user view (moderator/admin read-only; never leaks secrets)
  const adminUserDetailMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
  if (adminUserDetailMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(adminUserDetailMatch[1]);
    const userRow = await env.DB.prepare(
      `SELECT id, username, display_name, email, bio, location, platform_role, availability,
              is_demo, email_verified_at, deactivated_at, created_at, updated_at
       FROM users WHERE id = ? LIMIT 1`
    )
      .bind(targetUserId)
      .first<Record<string, unknown>>();
    if (!userRow) {
      return jsonResponse({ error: 'Account not found.' }, 404, request, env, { noStore: true });
    }
    const [projectsCount, postsCount, contributionsCount, reportsFiledCount, activeSessionCount] = await Promise.all([
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM project_members WHERE user_id = ?', [targetUserId]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM community_posts WHERE author_id = ?', [targetUserId]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM contributions WHERE user_id = ?', [targetUserId]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM reports WHERE reporter_id = ?', [targetUserId]),
      safeCount(env.DB, 'SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ? AND expires_at > ?', [targetUserId, new Date().toISOString()]),
    ]);
    let restrictions: Array<Record<string, unknown>> = [];
    try {
      const rstRows = await env.DB.prepare(
        `SELECT ar.id, ar.reason, ar.restriction_type AS restrictionType,
                u.username AS restrictedByUsername, ar.restored_at AS restoredAt, ar.created_at AS createdAt
         FROM account_restrictions ar
         LEFT JOIN users u ON u.id = ar.restricted_by_user_id
         WHERE ar.user_id = ?
         ORDER BY ar.created_at DESC
         LIMIT 50`
      ).bind(targetUserId).all<Record<string, unknown>>();
      restrictions = rstRows.results ?? [];
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }
    let auditLogs: Array<Record<string, unknown>> = [];
    try {
      const audRows = await env.DB.prepare(
        `SELECT a.id, a.action, a.target_type AS targetType, a.target_id AS targetId,
                u.username AS actorUsername, a.metadata_json AS metadataJson, a.created_at AS createdAt
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE a.target_id = ? OR a.actor_user_id = ?
         ORDER BY a.created_at DESC
         LIMIT 30`
      ).bind(targetUserId, targetUserId).all<Record<string, unknown>>();
      auditLogs = audRows.results ?? [];
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }
    return jsonResponse(
      {
        user: userRow,
        activity: {
          projectsCount,
          postsCount,
          contributionsCount,
          reportsFiledCount,
          activeSessionCount,
        },
        restrictions,
        auditLogs,
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Admin Control Center: Role assignment (admin-only, self-demotion, demo, deactivated & last-admin guards; revokes sessions on demotion)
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
    if (target.is_demo === 1) {
      return jsonResponse({ error: 'Demo account roles cannot be modified.' }, 400, request, env, { noStore: true });
    }
    if (target.deactivated_at && nextRole !== 'user') {
      return jsonResponse({ error: 'Reactivate this account before granting elevated roles.' }, 400, request, env, { noStore: true });
    }
    if (target.id === auth.user.id && nextRole !== 'admin') {
      return jsonResponse({ error: 'Administrators cannot remove their own administrator role.' }, 400, request, env, { noStore: true });
    }
    if (target.platform_role === 'admin' && nextRole !== 'admin' && !target.deactivated_at) {
      const otherAdmins = await countOtherActiveRealAdmins(env.DB, target.id);
      if (otherAdmins < 1) {
        return jsonResponse(
          { error: 'Cannot demote the last active non-demo administrator.' },
          409,
          request,
          env,
          { noStore: true }
        );
      }
    }
    const roleRank = (r: string) => (r === 'admin' ? 3 : r === 'moderator' ? 2 : 1);
    const isDemotion = roleRank(nextRole) < roleRank(target.platform_role);
    let sessionsRevoked = 0;
    if (isDemotion) {
      const results = await env.DB.batch([
        env.DB.prepare('UPDATE users SET platform_role = ?, updated_at = ? WHERE id = ?').bind(nextRole, new Date().toISOString(), target.id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
      ]);
      sessionsRevoked = Number(results[1]?.meta?.changes ?? 0);
    } else {
      await env.DB.prepare('UPDATE users SET platform_role = ?, updated_at = ? WHERE id = ?').bind(nextRole, new Date().toISOString(), target.id).run();
    }
    await writeAuditLog(env.DB, auth.user.id, `admin.role_changed_${nextRole}`, 'user', target.id, null, {
      previousRole: target.platform_role,
      nextRole,
      sessionsRevoked,
    });
    return jsonResponse({ ok: true, userId: target.id, role: nextRole, previousRole: target.platform_role, sessionsRevoked }, 200, request, env, { noStore: true });
  }

  // Admin Control Center: Restrict / suspend user (admin-only; revokes sessions on suspend & protects last admin)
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
    const target = await env.DB.prepare(
      'SELECT id, platform_role, is_demo, deactivated_at FROM users WHERE id = ?'
    )
      .bind(targetUserId)
      .first<{ id: string; platform_role: string; is_demo: number; deactivated_at: string | null }>();
    if (!target) {
      return jsonResponse({ error: 'Target user not found.' }, 404, request, env, { noStore: true });
    }
    if (target.is_demo === 1) {
      return jsonResponse({ error: 'Demo accounts cannot be restricted.' }, 400, request, env, { noStore: true });
    }
    if (restrictionType === 'suspended' && target.platform_role === 'admin' && !target.deactivated_at) {
      const otherAdmins = await countOtherActiveRealAdmins(env.DB, target.id);
      if (otherAdmins < 1) {
        return jsonResponse({ error: 'Cannot suspend the last active non-demo administrator.' }, 409, request, env, { noStore: true });
      }
    }
    const id = `rst-${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    let sessionsRevoked = 0;
    try {
      if (restrictionType === 'suspended') {
        const results = await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO account_restrictions (id, user_id, reason, restriction_type, restricted_by_user_id, restored_at, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?)`
          ).bind(id, targetUserId, reason, restrictionType, auth.user.id, createdAt),
          env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(targetUserId),
        ]);
        sessionsRevoked = Number(results[1]?.meta?.changes ?? 0);
      } else {
        await env.DB.prepare(
          `INSERT INTO account_restrictions (id, user_id, reason, restriction_type, restricted_by_user_id, restored_at, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?)`
        )
          .bind(id, targetUserId, reason, restrictionType, auth.user.id, createdAt)
          .run();
      }
      await writeAuditLog(env.DB, auth.user.id, `admin.user_${restrictionType}`, 'user', targetUserId, null, {
        restrictionType,
        reason,
        sessionsRevoked,
      });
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
          sessionsRevoked,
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
      await writeAuditLog(env.DB, auth.user.id, 'admin.user_restored', 'user', targetUserId, null, {
        restoredCount: Number(res.meta?.changes ?? 0),
      });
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

  // Admin Control Center: Account session inspection & revocation (admin-only; never exposes token_hash)
  const adminSessionsMatch = /^\/api\/admin\/users\/([^/]+)\/sessions$/.exec(pathname);
  if (adminSessionsMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can inspect user sessions.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(adminSessionsMatch[1]);
    const rows = await env.DB.prepare(
      `SELECT id, created_at AS createdAt, last_seen_at AS lastSeenAt, expires_at AS expiresAt
       FROM sessions
       WHERE user_id = ? AND expires_at > ?
       ORDER BY COALESCE(last_seen_at, created_at) DESC
       LIMIT 100`
    )
      .bind(targetUserId, new Date().toISOString())
      .all<Record<string, unknown>>();
    return jsonResponse({ sessions: rows.results ?? [] }, 200, request, env, { noStore: true });
  }

  const adminRevokeAllSessionsMatch = /^\/api\/admin\/users\/([^/]+)\/sessions\/revoke-all$/.exec(pathname);
  if (adminRevokeAllSessionsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can revoke user sessions.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(adminRevokeAllSessionsMatch[1]);
    const target = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(targetUserId).first<{ id: string }>();
    if (!target) return jsonResponse({ error: 'Account not found.' }, 404, request, env, { noStore: true });
    const res = await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(targetUserId).run();
    const revokedCount = Number(res.meta?.changes ?? 0);
    await writeAuditLog(env.DB, auth.user.id, 'admin.sessions_revoked_all', 'user', targetUserId, null, { revokedCount });
    return jsonResponse({ ok: true, userId: targetUserId, revokedCount }, 200, request, env, { noStore: true });
  }

  const adminSingleSessionMatch = /^\/api\/admin\/users\/([^/]+)\/sessions\/([^/]+)$/.exec(pathname);
  if (adminSingleSessionMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can revoke user sessions.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(adminSingleSessionMatch[1]);
    const sessionId = decodeURIComponent(adminSingleSessionMatch[2]);
    const res = await env.DB.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(sessionId, targetUserId).run();
    if (!Number(res.meta?.changes ?? 0)) {
      return jsonResponse({ error: 'Session not found.' }, 404, request, env, { noStore: true });
    }
    await writeAuditLog(env.DB, auth.user.id, 'admin.session_revoked', 'user', targetUserId, null, { sessionId });
    return jsonResponse({ ok: true, userId: targetUserId, sessionId }, 200, request, env, { noStore: true });
  }

  // Admin Control Center: Deactivate / Reactivate user account (admin-only with self, demo, last-admin guards)
  const adminDeactivateMatch = /^\/api\/admin\/users\/([^/]+)\/deactivate$/.exec(pathname);
  if (adminDeactivateMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can deactivate accounts.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(adminDeactivateMatch[1]);
    if (targetUserId === auth.user.id) {
      return jsonResponse({ error: 'Administrators cannot deactivate their own account from the control center.' }, 400, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ reason?: string; confirmation?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    if (body.data?.confirmation !== 'DEACTIVATE') {
      return jsonResponse({ error: 'Type DEACTIVATE to confirm account deactivation.' }, 400, request, env, { noStore: true });
    }
    const reason = String(body.data?.reason ?? '').trim();
    if (reason.length < 8) {
      return jsonResponse({ error: 'Provide a clear reason (at least 8 characters).' }, 400, request, env, { noStore: true });
    }
    const target = await env.DB.prepare(
      'SELECT id, platform_role, is_demo, deactivated_at FROM users WHERE id = ?'
    )
      .bind(targetUserId)
      .first<{ id: string; platform_role: string; is_demo: number; deactivated_at: string | null }>();
    if (!target) return jsonResponse({ error: 'Account not found.' }, 404, request, env, { noStore: true });
    if (target.is_demo === 1) return jsonResponse({ error: 'Demo accounts cannot be deactivated.' }, 400, request, env, { noStore: true });
    if (target.deactivated_at) return jsonResponse({ error: 'Account is already deactivated.' }, 400, request, env, { noStore: true });
    if (target.platform_role === 'admin') {
      const otherAdmins = await countOtherActiveRealAdmins(env.DB, target.id);
      if (otherAdmins < 1) {
        return jsonResponse({ error: 'Cannot deactivate the last active non-demo administrator.' }, 409, request, env, { noStore: true });
      }
    }
    const now = new Date().toISOString();
    const results = await env.DB.batch([
      env.DB.prepare('UPDATE users SET deactivated_at = ?, updated_at = ? WHERE id = ?').bind(now, now, target.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
    ]);
    const sessionsRevoked = Number(results[1]?.meta?.changes ?? 0);
    await writeAuditLog(env.DB, auth.user.id, 'admin.user_deactivated', 'user', target.id, null, { reason, sessionsRevoked });
    return jsonResponse({ ok: true, userId: target.id, deactivatedAt: now, sessionsRevoked }, 200, request, env, { noStore: true });
  }

  const adminReactivateMatch = /^\/api\/admin\/users\/([^/]+)\/reactivate$/.exec(pathname);
  if (adminReactivateMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can reactivate accounts.' }, 403, request, env, { noStore: true });
    }
    const targetUserId = decodeURIComponent(adminReactivateMatch[1]);
    const target = await env.DB.prepare(
      'SELECT id, is_demo, deactivated_at FROM users WHERE id = ?'
    )
      .bind(targetUserId)
      .first<{ id: string; is_demo: number; deactivated_at: string | null }>();
    if (!target) return jsonResponse({ error: 'Account not found.' }, 404, request, env, { noStore: true });
    if (target.is_demo === 1) return jsonResponse({ error: 'Demo accounts cannot be reactivated here.' }, 400, request, env, { noStore: true });
    if (!target.deactivated_at) return jsonResponse({ error: 'Account is already active.' }, 400, request, env, { noStore: true });
    const now = new Date().toISOString();
    await env.DB.prepare('UPDATE users SET deactivated_at = NULL, updated_at = ? WHERE id = ?').bind(now, target.id).run();
    await writeAuditLog(env.DB, auth.user.id, 'admin.user_reactivated', 'user', target.id);
    return jsonResponse({ ok: true, userId: target.id, reactivatedAt: now }, 200, request, env, { noStore: true });
  }

  // Admin Control Center: Organizations oversight (read-only moderator/admin)
  if (pathname === '/api/admin/organizations' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 0);
    const whereClause = q ? 'WHERE (LOWER(o.name) LIKE ? OR LOWER(o.slug) LIKE ?)' : '';
    const params = q ? [`%${q}%`, `%${q}%`] : [];
    try {
      const [rows, countRow] = await Promise.all([
        env.DB.prepare(
          `SELECT o.id, o.name, o.slug, o.org_type AS orgType, o.created_at AS createdAt,
                  (SELECT COUNT(*) FROM organization_members m WHERE m.organization_id = o.id) AS memberCount,
                  (SELECT COUNT(*) FROM organization_teams t WHERE t.organization_id = o.id) AS teamCount,
                  (SELECT COUNT(*) FROM organization_projects p WHERE p.organization_id = o.id) AS projectCount
           FROM organizations o
           ${whereClause}
           ORDER BY o.created_at DESC
           LIMIT ? OFFSET ?`
        ).bind(...params, limit, offset).all<Record<string, unknown>>(),
        env.DB.prepare(`SELECT COUNT(*) AS cnt FROM organizations o ${whereClause}`).bind(...params).first<{ cnt: number }>(),
      ]);
      return jsonResponse({ organizations: rows.results ?? [], total: Number(countRow?.cnt ?? 0), limit, offset }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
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
    let lastTestEmail: {
      status: 'sent' | 'failed';
      provider: string | null;
      recipientDomain: string | null;
      createdAt: string;
      actorUsername: string | null;
    } | null = null;
    try {
      const row = await env.DB.prepare(
        `SELECT a.action, a.metadata_json AS metadataJson, a.created_at AS createdAt, u.username AS actorUsername
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE a.action IN ('admin.email_test_sent', 'admin.email_test_failed')
         ORDER BY a.created_at DESC
         LIMIT 1`
      ).first<{ action: string; metadataJson: string | null; createdAt: string; actorUsername: string | null }>();
      if (row) {
        let meta: Record<string, unknown> = {};
        try {
          if (row.metadataJson) meta = JSON.parse(row.metadataJson) as Record<string, unknown>;
        } catch {
          meta = {};
        }
        lastTestEmail = {
          status: row.action === 'admin.email_test_sent' ? 'sent' : 'failed',
          provider: typeof meta.provider === 'string' ? meta.provider : null,
          recipientDomain: typeof meta.recipientDomain === 'string' ? meta.recipientDomain : null,
          createdAt: row.createdAt,
          actorUsername: row.actorUsername ?? null,
        };
      }
    } catch (err) {
      if (!isMissingSchemaError(err)) throw err;
    }

    return jsonResponse(
      {
        ...health,
        fromAddress: config.fromAddress || null,
        fromName: config.fromName || null,
        appPublicUrl: config.appPublicUrl || null,
        resendConfigured: Boolean(env.RESEND_API_KEY),
        lastTestEmail,
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Admin Control Center: Rate-limited live test email dispatch (admin-only, never leaks secrets)
  if (pathname === '/api/admin/email/test' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Only platform administrators can send test emails.' }, 403, request, env, { noStore: true });
    }
    if (auth.user.is_demo === 1 || auth.user.deactivated_at) {
      return jsonResponse({ error: 'This account is not permitted to send test emails.' }, 403, request, env, { noStore: true });
    }
    const emailConfig = resolveEmailConfig(env);
    if (!emailConfig.configured) {
      return jsonResponse(
        {
          ok: false,
          configured: false,
          provider: emailConfig.provider,
          status: 'email_unconfigured',
          error: 'Email delivery is not configured yet. Configure Gmail OAuth (GMAIL_REFRESH_TOKEN) or Resend before sending a test email.',
        },
        501,
        request,
        env,
        { noStore: true }
      );
    }

    const body = await readJsonBody<{ to?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const requestedTo = typeof body.data?.to === 'string' && body.data.to.trim()
      ? body.data.to.trim().toLowerCase()
      : auth.user.email.trim().toLowerCase();
    if (!isValidEmailAddress(requestedTo)) {
      return jsonResponse({ error: 'Provide a valid recipient email address.' }, 400, request, env, { noStore: true });
    }
    if (!checkAdminEmailTestRateLimit(auth.user.id)) {
      return jsonResponse(
        { error: 'Test email limit reached (3 per hour). Wait before sending another test.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'retry-after': '3600' } }
      );
    }

    const recipientDomain = requestedTo.split('@')[1] ?? 'unknown';
    const sentAt = new Date().toISOString();
    const subject = 'Draftwork transactional email test';
    const text = [
      'This is a live transactional email delivery test initiated from the Draftwork Admin Control Center.',
      '',
      `Provider: ${emailConfig.provider}`,
      `From: ${emailConfig.fromName} <${emailConfig.fromAddress}>`,
      `Sent at: ${sentAt}`,
      `Initiated by: @${auth.user.username}`,
      '',
      'No credentials or tokens were included in this message.',
    ].join('\n');
    const html = [
      '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;line-height:1.5;color:#111">',
      '<h2 style="margin:0 0 12px">Draftwork email delivery test</h2>',
      '<p>This message confirms transactional email delivery from the Draftwork Admin Control Center.</p>',
      `<p><strong>Provider:</strong> ${emailConfig.provider}<br/><strong>Sent at:</strong> ${sentAt}</p>`,
      '<p style="color:#555;font-size:12px">No credentials or tokens are included in this message.</p>',
      '</div>',
    ].join('');

    const sendResult = await sendEmailWithRetry(emailConfig, {
      to: requestedTo,
      subject,
      text,
      html,
    });

    await writeAuditLog(
      env.DB,
      auth.user.id,
      sendResult.ok ? 'admin.email_test_sent' : 'admin.email_test_failed',
      'email',
      emailConfig.provider,
      null,
      {
        provider: emailConfig.provider,
        recipientDomain,
        status: sendResult.ok ? 'sent' : 'failed',
      }
    );

    if (!sendResult.ok) {
      return jsonResponse(
        {
          ok: false,
          provider: emailConfig.provider,
          error: sendResult.error ?? 'Failed to send test email.',
        },
        502,
        request,
        env,
        { noStore: true }
      );
    }

    return jsonResponse(
      {
        ok: true,
        provider: emailConfig.provider,
        recipientDomain,
        sentAt,
        message: `Test email sent via ${emailConfig.provider} to ${requestedTo}.`,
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
          gmailOAuth: Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET),
          gmailRefreshToken: Boolean(env.GMAIL_REFRESH_TOKEN),
          resend: Boolean(env.RESEND_API_KEY),
          emailConfigured: resolveEmailConfig(env).configured,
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

  // -------------------------------------------------------------------------
  // Workstream 1: Community 2.0 (migration 0008_v3_community_mentorship.sql)
  // -------------------------------------------------------------------------
  if (pathname === '/api/community/topics/subscriptions' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        'SELECT topic_slug FROM community_topic_subscriptions WHERE user_id = ? ORDER BY created_at ASC'
      )
        .bind(auth.user.id)
        .all<{ topic_slug: string }>();
      return jsonResponse(
        { topics: (rows.results ?? []).map((r) => r.topic_slug) },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/community/topics/subscriptions' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ topicSlug?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const slug = String(body.data?.topicSlug ?? '').trim().toLowerCase();
    if (!COMMUNITY_TOPIC_CHANNELS.some((c) => c.slug === slug)) {
      return jsonResponse({ error: 'Unknown topic channel.' }, 400, request, env, { noStore: true });
    }
    try {
      const existing = await env.DB.prepare(
        'SELECT id FROM community_topic_subscriptions WHERE user_id = ? AND topic_slug = ?'
      )
        .bind(auth.user.id, slug)
        .first<{ id: string }>();
      let subscribed = false;
      if (existing) {
        await env.DB.prepare('DELETE FROM community_topic_subscriptions WHERE id = ?').bind(existing.id).run();
      } else {
        await env.DB.prepare(
          'INSERT INTO community_topic_subscriptions (id, user_id, topic_slug, created_at) VALUES (?, ?, ?, ?)'
        )
          .bind(`tsub-${crypto.randomUUID()}`, auth.user.id, slug, new Date().toISOString())
          .run();
        subscribed = true;
      }
      const rows = await env.DB.prepare(
        'SELECT topic_slug FROM community_topic_subscriptions WHERE user_id = ? ORDER BY created_at ASC'
      )
        .bind(auth.user.id)
        .all<{ topic_slug: string }>();
      return jsonResponse(
        { topicSlug: slug, subscribed, topics: (rows.results ?? []).map((r) => r.topic_slug) },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/community/bookmarks' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        'SELECT post_id FROM community_bookmarks WHERE user_id = ? ORDER BY created_at DESC'
      )
        .bind(auth.user.id)
        .all<{ post_id: string }>();
      return jsonResponse(
        { postIds: (rows.results ?? []).map((r) => r.post_id) },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  const bookmarkMatch = /^\/api\/community\/([^/]+)\/bookmark$/.exec(pathname);
  if (bookmarkMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const postId = decodeURIComponent(bookmarkMatch[1]);
    try {
      const post = await env.DB.prepare('SELECT id FROM community_posts WHERE id = ?')
        .bind(postId)
        .first<{ id: string }>();
      if (!post) {
        return jsonResponse({ error: 'Community post not found.' }, 404, request, env, { noStore: true });
      }
      const existing = await env.DB.prepare(
        'SELECT id FROM community_bookmarks WHERE user_id = ? AND post_id = ?'
      )
        .bind(auth.user.id, post.id)
        .first<{ id: string }>();
      let bookmarked = false;
      if (existing) {
        await env.DB.prepare('DELETE FROM community_bookmarks WHERE id = ?').bind(existing.id).run();
      } else {
        await env.DB.prepare(
          'INSERT INTO community_bookmarks (id, user_id, post_id, created_at) VALUES (?, ?, ?, ?)'
        )
          .bind(`cbmk-${crypto.randomUUID()}`, auth.user.id, post.id, new Date().toISOString())
          .run();
        bookmarked = true;
      }
      const rows = await env.DB.prepare(
        'SELECT post_id FROM community_bookmarks WHERE user_id = ? ORDER BY created_at DESC'
      )
        .bind(auth.user.id)
        .all<{ post_id: string }>();
      return jsonResponse(
        { postId: post.id, bookmarked, postIds: (rows.results ?? []).map((r) => r.post_id) },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  // Community 2.0: accepted answers, revision history, related posts, and attribution.
  if (pathname === '/api/community/accepted-answers' && method === 'GET') {
    try {
      const rows = await env.DB.prepare(
        'SELECT aa.post_id, aa.comment_id, u.username AS accepted_by, aa.accepted_at ' +
        'FROM community_accepted_answers aa LEFT JOIN users u ON u.id = aa.accepted_by_user_id'
      ).all<{ post_id: string; comment_id: string; accepted_by: string | null; accepted_at: string }>();
      const acceptedAnswers: Record<string, { commentId: string; acceptedBy: string; acceptedAt: string }> = {};
      for (const row of rows.results ?? []) {
        acceptedAnswers[row.post_id] = {
          commentId: row.comment_id,
          acceptedBy: row.accepted_by ?? '',
          acceptedAt: row.accepted_at,
        };
      }
      return jsonResponse({ acceptedAnswers }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  const communityAcceptMatch = /^\/api\/community\/([^/]+)\/accept-answer$/.exec(pathname);
  if (communityAcceptMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const postId = decodeURIComponent(communityAcceptMatch[1]);
    const body = await readJsonBody<{ commentId?: unknown }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const commentId = typeof body.data?.commentId === 'string' ? body.data.commentId.trim() : '';
    if (!commentId || commentId.length > 128) {
      return jsonResponse({ error: 'Provide a valid commentId.' }, 400, request, env, { noStore: true });
    }
    try {
      const post = await env.DB.prepare(
        'SELECT id, user_id, project_id FROM community_posts WHERE id = ? AND is_demo = 0',
      ).bind(postId).first<{ id: string; user_id: string; project_id: string | null }>();
      if (!post) return jsonResponse({ error: 'Community post not found.' }, 404, request, env, { noStore: true });
      if (post.user_id !== auth.user.id && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only the question author or a moderator can mark an accepted answer.' }, 403, request, env, { noStore: true });
      }
      const reply = await env.DB.prepare(
        'SELECT id FROM community_post_comments WHERE id = ? AND post_id = ? AND is_demo = 0',
      ).bind(commentId, post.id).first<{ id: string }>();
      if (!reply) {
        return jsonResponse({ error: 'The selected reply does not belong to this post.' }, 400, request, env, { noStore: true });
      }
      const acceptedAt = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO community_accepted_answers (post_id, comment_id, accepted_by_user_id, accepted_at) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(post_id) DO UPDATE SET comment_id = excluded.comment_id, accepted_by_user_id = excluded.accepted_by_user_id, accepted_at = excluded.accepted_at',
      ).bind(post.id, commentId, auth.user.id, acceptedAt).run();
      await writeAuditLog(env.DB, auth.user.id, 'community.answer_accepted', 'community_post', post.id, post.project_id);
      return jsonResponse({
        postId: post.id,
        accepted: { commentId, acceptedBy: auth.user.username, acceptedAt },
      }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  const communityRevisionsMatch = /^\/api\/community\/([^/]+)\/revisions$/.exec(pathname);
  if (communityRevisionsMatch && method === 'GET') {
    const postId = decodeURIComponent(communityRevisionsMatch[1]);
    try {
      const post = await env.DB.prepare('SELECT id FROM community_posts WHERE id = ? AND is_demo = 0')
        .bind(postId).first<{ id: string }>();
      if (!post) return jsonResponse({ error: 'Community post not found.' }, 404, request, env, { noStore: true });
      const rows = await env.DB.prepare(
        'SELECT r.version_number, r.title, r.content, r.edit_summary, r.created_at, u.username AS editor ' +
        'FROM community_post_revisions r LEFT JOIN users u ON u.id = r.editor_id ' +
        'WHERE r.post_id = ? ORDER BY r.version_number DESC LIMIT 20',
      ).bind(post.id).all<{
        version_number: number;
        title: string;
        content: string;
        edit_summary: string;
        created_at: string;
        editor: string | null;
      }>();
      return jsonResponse({
        revisions: (rows.results ?? []).map((row) => ({
          version: Number(row.version_number),
          title: row.title,
          content: row.content,
          editSummary: row.edit_summary,
          editor: row.editor ?? 'Former member',
          createdAt: row.created_at,
        })),
      }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  const communityRelatedMatch = /^\/api\/community\/([^/]+)\/related$/.exec(pathname);
  if (communityRelatedMatch && method === 'GET') {
    const postId = decodeURIComponent(communityRelatedMatch[1]);
    try {
      const rows = await env.DB.prepare(
        'SELECT p.id, p.user_id AS userId, p.project_id AS projectId, p.category, p.title, p.content, ' +
        'p.reactions_count AS reactionsCount, p.created_at AS createdAt, p.updated_at AS updatedAt, ' +
        'u.username, u.display_name AS displayName ' +
        'FROM community_posts p JOIN users u ON u.id = p.user_id WHERE p.is_demo = 0 ' +
        'ORDER BY p.created_at DESC LIMIT 100',
      ).all<{
        id: string; userId: string; projectId: string | null; category: string; title: string; content: string;
        reactionsCount: number; createdAt: string; updatedAt: string; username: string; displayName: string;
      }>();
      const allPosts = rows.results ?? [];
      const post = allPosts.find((candidate) => candidate.id === postId);
      if (!post) return jsonResponse({ error: 'Community post not found.' }, 404, request, env, { noStore: true });
      const related = rankRelatedPosts(post, allPosts, 4);
      return jsonResponse({ related }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  const communityReputationMatch = /^\/api\/community\/reputation\/([^/]+)$/.exec(pathname);
  if (communityReputationMatch && method === 'GET') {
    const username = decodeURIComponent(communityReputationMatch[1]);
    try {
      const target = await env.DB.prepare(
        'SELECT id, username FROM users WHERE username = ? COLLATE NOCASE AND deactivated_at IS NULL',
      ).bind(username).first<{ id: string; username: string }>();
      if (!target) return jsonResponse({ error: 'Developer not found.' }, 404, request, env, { noStore: true });
      const counts = await env.DB.prepare(
        "SELECT " +
        "(SELECT COUNT(*) FROM contributions WHERE user_id = ? AND verification_status = 'maintainer_approved' AND is_demo = 0) AS maintainer_approved, " +
        "(SELECT COUNT(*) FROM community_accepted_answers aa JOIN community_post_comments c ON c.id = aa.comment_id WHERE c.user_id = ? AND c.is_demo = 0) AS accepted_answers, " +
        "(SELECT COUNT(*) FROM community_posts WHERE user_id = ? AND is_demo = 0) AS published_posts, " +
        "(SELECT COUNT(*) FROM contributions WHERE user_id = ? AND verification_status = 'self_reported' AND is_demo = 0) AS self_reported",
      ).bind(target.id, target.id, target.id, target.id).first<{
        maintainer_approved: number; accepted_answers: number; published_posts: number; self_reported: number;
      }>();
      return jsonResponse({
        username: target.username,
        reputation: buildReputationBreakdown({
          maintainerApprovedContributions: Number(counts?.maintainer_approved ?? 0),
          acceptedAnswers: Number(counts?.accepted_answers ?? 0),
          publishedPosts: Number(counts?.published_posts ?? 0),
          selfReportedContributions: Number(counts?.self_reported ?? 0),
        }),
      }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Workstream 2: Mentorship & Learning (migration 0008_v3_community_mentorship.sql)
  // -------------------------------------------------------------------------
  if (pathname === '/api/mentorship/mentors' && method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const availability = (url.searchParams.get('availability') ?? 'all').trim();
    try {
      const conditions: string[] = ["mp.role_mode IN ('mentor', 'both')", 'u.deactivated_at IS NULL'];
      const params: unknown[] = [];
      if (availability !== 'all' && VALID_AVAILABILITY.has(availability)) {
        conditions.push('mp.availability_status = ?');
        params.push(availability);
      }
      const rows = await env.DB.prepare(
        `SELECT mp.user_id, u.username, u.display_name, mp.role_mode, mp.declared_expertise_json,
                mp.learning_goals, mp.availability_status, mp.preferred_cadence, mp.max_mentees,
                mp.allow_contact_requests, mp.updated_at
         FROM mentorship_profiles mp
         INNER JOIN users u ON u.id = mp.user_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY mp.updated_at DESC
         LIMIT 100`
      )
        .bind(...params)
        .all<{
          user_id: string;
          username: string;
          display_name: string;
          role_mode: string;
          declared_expertise_json: string;
          learning_goals: string;
          availability_status: string;
          preferred_cadence: string;
          max_mentees: number;
          allow_contact_requests: number;
          updated_at: string;
        }>();
      const mentors = (rows.results ?? [])
        .map((r) => ({
          userId: r.user_id,
          username: r.username,
          displayName: r.display_name,
          roleMode: r.role_mode,
          declaredExpertise: parseStringArrayJson(r.declared_expertise_json),
          learningGoals: r.learning_goals,
          availabilityStatus: r.availability_status,
          preferredCadence: r.preferred_cadence,
          maxMentees: Number(r.max_mentees ?? 2),
          allowContactRequests: Boolean(r.allow_contact_requests),
          updatedAt: r.updated_at,
        }))
        .filter((m) => !q || `${m.displayName} ${m.username} ${m.declaredExpertise.join(' ')}`.toLowerCase().includes(q));
      return jsonResponse(
        {
          mentors,
          note: 'Expertise tags are self-declared unless backed by verified project contributions.',
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/mentorship/profile' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const row = await env.DB.prepare(
        `SELECT mp.user_id, u.username, u.display_name, mp.role_mode, mp.declared_expertise_json,
                mp.learning_goals, mp.availability_status, mp.preferred_cadence, mp.max_mentees,
                mp.allow_contact_requests, mp.updated_at
         FROM mentorship_profiles mp
         INNER JOIN users u ON u.id = mp.user_id
         WHERE mp.user_id = ?`
      )
        .bind(auth.user.id)
        .first<{
          user_id: string;
          username: string;
          display_name: string;
          role_mode: string;
          declared_expertise_json: string;
          learning_goals: string;
          availability_status: string;
          preferred_cadence: string;
          max_mentees: number;
          allow_contact_requests: number;
          updated_at: string;
        }>();
      const profile = row
        ? {
            userId: row.user_id,
            username: row.username,
            displayName: row.display_name,
            roleMode: row.role_mode,
            declaredExpertise: parseStringArrayJson(row.declared_expertise_json),
            learningGoals: row.learning_goals,
            availabilityStatus: row.availability_status,
            preferredCadence: row.preferred_cadence,
            maxMentees: Number(row.max_mentees ?? 2),
            allowContactRequests: Boolean(row.allow_contact_requests),
            updatedAt: row.updated_at,
          }
        : null;
      return jsonResponse({ profile }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/mentorship/profile' && method === 'PUT') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{
      roleMode?: string;
      declaredExpertise?: unknown;
      learningGoals?: string;
      availabilityStatus?: string;
      preferredCadence?: string;
      maxMentees?: number;
      allowContactRequests?: boolean;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const roleMode = String(body.data?.roleMode ?? '');
    if (!VALID_ROLE_MODES.has(roleMode)) {
      return jsonResponse({ error: 'Choose mentor, learner, or both.' }, 400, request, env, { noStore: true });
    }
    const availabilityStatus = String(body.data?.availabilityStatus ?? 'open');
    if (!VALID_AVAILABILITY.has(availabilityStatus)) {
      return jsonResponse({ error: 'Choose open, limited, or paused availability.' }, 400, request, env, { noStore: true });
    }
    const declaredExpertise = Array.isArray(body.data?.declaredExpertise)
      ? body.data.declaredExpertise
          .map((item) => String(item ?? '').trim())
          .filter((item) => item.length >= 1 && item.length <= 40)
          .slice(0, 12)
      : [];
    const learningGoals = String(body.data?.learningGoals ?? '').trim().slice(0, 600);
    const preferredCadence = String(body.data?.preferredCadence ?? 'biweekly').trim().slice(0, 40) || 'biweekly';
    const rawMax = Number(body.data?.maxMentees ?? 2);
    const maxMentees = Number.isInteger(rawMax) ? Math.min(Math.max(rawMax, 0), 20) : 2;
    const allowContactRequests = typeof body.data?.allowContactRequests === 'boolean' ? body.data.allowContactRequests : true;
    const updatedAt = new Date().toISOString();

    try {
      await env.DB.prepare(
        `INSERT INTO mentorship_profiles (
           user_id, role_mode, declared_expertise_json, learning_goals,
           availability_status, preferred_cadence, max_mentees, allow_contact_requests, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           role_mode = excluded.role_mode,
           declared_expertise_json = excluded.declared_expertise_json,
           learning_goals = excluded.learning_goals,
           availability_status = excluded.availability_status,
           preferred_cadence = excluded.preferred_cadence,
           max_mentees = excluded.max_mentees,
           allow_contact_requests = excluded.allow_contact_requests,
           updated_at = excluded.updated_at`
      )
        .bind(
          auth.user.id,
          roleMode,
          JSON.stringify(declaredExpertise),
          learningGoals,
          availabilityStatus,
          preferredCadence,
          maxMentees,
          allowContactRequests ? 1 : 0,
          updatedAt
        )
        .run();
      return jsonResponse(
        {
          profile: {
            userId: auth.user.id,
            username: auth.user.username,
            displayName: auth.user.display_name,
            roleMode,
            declaredExpertise,
            learningGoals,
            availabilityStatus,
            preferredCadence,
            maxMentees,
            allowContactRequests,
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
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/mentorship/requests' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        `SELECT mr.id, mr.mentor_id, mu.username AS mentor_username,
                mr.learner_id, lu.username AS learner_username,
                mr.topic, mr.goals_summary, mr.status, mr.created_at, mr.responded_at
         FROM mentorship_requests mr
         INNER JOIN users mu ON mu.id = mr.mentor_id
         INNER JOIN users lu ON lu.id = mr.learner_id
         WHERE mr.mentor_id = ? OR mr.learner_id = ?
         ORDER BY mr.created_at DESC
         LIMIT 100`
      )
        .bind(auth.user.id, auth.user.id)
        .all<{
          id: string;
          mentor_id: string;
          mentor_username: string;
          learner_id: string;
          learner_username: string;
          topic: string;
          goals_summary: string;
          status: string;
          created_at: string;
          responded_at: string | null;
        }>();
      return jsonResponse(
        {
          requests: (rows.results ?? []).map((r) => ({
            id: r.id,
            mentorId: r.mentor_id,
            mentorUsername: r.mentor_username,
            learnerId: r.learner_id,
            learnerUsername: r.learner_username,
            topic: r.topic,
            goalsSummary: r.goals_summary,
            status: r.status,
            createdAt: r.created_at,
            respondedAt: r.responded_at,
          })),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/mentorship/requests' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ mentorId?: string; topic?: string; goalsSummary?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const mentorId = String(body.data?.mentorId ?? '').trim();
    const topic = String(body.data?.topic ?? '').trim().slice(0, 160);
    const goalsSummary = String(body.data?.goalsSummary ?? '').trim().slice(0, 600);
    if (!mentorId || mentorId === auth.user.id || topic.length < 3) {
      return jsonResponse({ error: 'Select another mentor and provide a topic (min 3 characters).' }, 400, request, env, {
        noStore: true,
      });
    }
    try {
      const mentor = await env.DB.prepare('SELECT id, username, deactivated_at FROM users WHERE id = ?')
        .bind(mentorId)
        .first<{ id: string; username: string; deactivated_at: string | null }>();
      if (!mentor || mentor.deactivated_at) {
        return jsonResponse({ error: 'Mentor not found.' }, 404, request, env, { noStore: true });
      }
      const mentorProfile = await env.DB.prepare(
        'SELECT role_mode, availability_status, max_mentees, allow_contact_requests FROM mentorship_profiles WHERE user_id = ?'
      )
        .bind(mentor.id)
        .first<{
          role_mode: string;
          availability_status: string;
          max_mentees: number;
          allow_contact_requests: number;
        }>();
      if (!mentorProfile || !['mentor', 'both'].includes(mentorProfile.role_mode)) {
        return jsonResponse({ error: 'This user has not enabled a mentor profile.' }, 409, request, env, { noStore: true });
      }
      if (mentorProfile.availability_status === 'paused' || Number(mentorProfile.allow_contact_requests) !== 1) {
        return jsonResponse({ error: 'This mentor is not accepting incoming requests.' }, 403, request, env, { noStore: true });
      }

      const duplicate = await env.DB.prepare(
        "SELECT id FROM mentorship_requests WHERE mentor_id = ? AND learner_id = ? AND status IN ('pending', 'accepted') LIMIT 1"
      )
        .bind(mentor.id, auth.user.id)
        .first<{ id: string }>();
      if (duplicate) {
        return jsonResponse({ error: 'You already have an active mentorship request with this mentor.' }, 409, request, env, { noStore: true });
      }

      const maxMentees = Math.max(0, Math.min(20, Number(mentorProfile.max_mentees ?? 0)));
      const activeCount = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM mentorship_requests WHERE mentor_id = ? AND status IN ('pending', 'accepted')"
      )
        .bind(mentor.id)
        .first<{ count: number }>();
      if (Number(activeCount?.count ?? 0) >= maxMentees) {
        return jsonResponse({ error: 'This mentor has reached their current mentee capacity.' }, 409, request, env, { noStore: true });
      }

      const id = `mreq-${crypto.randomUUID()}`;
      const createdAt = new Date().toISOString();
      // Enforce duplicate and capacity rules again in the INSERT itself so
      // concurrent requests cannot bypass the profile's mentee limit.
      const insertResult = await env.DB.prepare(
        `INSERT INTO mentorship_requests (id, mentor_id, learner_id, topic, goals_summary, status, created_at, responded_at)
         SELECT ?, ?, ?, ?, ?, 'pending', ?, NULL
         WHERE NOT EXISTS (
           SELECT 1 FROM mentorship_requests
           WHERE mentor_id = ? AND learner_id = ? AND status IN ('pending', 'accepted')
         )
         AND (
           SELECT COUNT(*) FROM mentorship_requests
           WHERE mentor_id = ? AND status IN ('pending', 'accepted')
         ) < ?`
      )
        .bind(id, mentor.id, auth.user.id, topic, goalsSummary, createdAt,
          mentor.id, auth.user.id, mentor.id, maxMentees)
        .run();
      if (Number(insertResult.meta?.changes ?? 0) !== 1) {
        return jsonResponse({ error: 'This mentor already has an active request from you or has reached their current mentee capacity.' }, 409, request, env, { noStore: true });
      }
      try {
        await env.DB.prepare(
          `INSERT INTO notifications (id, user_id, type, message, link_path, is_read, created_at)
           VALUES (?, ?, 'system', ?, '/mentorship', 0, ?)`
        )
          .bind(
            `ntf-${crypto.randomUUID()}`,
            mentor.id,
            `${auth.user.display_name} requested mentorship on "${topic}".`,
            createdAt
          )
          .run();
      } catch {
        // Non-fatal notification insert
      }
      return jsonResponse(
        {
          request: {
            id,
            mentorId: mentor.id,
            mentorUsername: mentor.username,
            learnerId: auth.user.id,
            learnerUsername: auth.user.username,
            topic,
            goalsSummary,
            status: 'pending',
            createdAt,
            respondedAt: null,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  const mentorshipRespondMatch = /^\/api\/mentorship\/requests\/([^/]+)\/respond$/.exec(pathname);
  if (mentorshipRespondMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const requestId = decodeURIComponent(mentorshipRespondMatch[1]);
    const body = await readJsonBody<{ status?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextStatus = body.data?.status;
    if (nextStatus !== 'accepted' && nextStatus !== 'declined') {
      return jsonResponse({ error: 'Choose accepted or declined.' }, 400, request, env, { noStore: true });
    }
    try {
      const existing = await env.DB.prepare(
        `SELECT mr.id, mr.mentor_id, mu.username AS mentor_username,
                mr.learner_id, lu.username AS learner_username,
                mr.topic, mr.goals_summary, mr.status, mr.created_at
         FROM mentorship_requests mr
         INNER JOIN users mu ON mu.id = mr.mentor_id
         INNER JOIN users lu ON lu.id = mr.learner_id
         WHERE mr.id = ?`
      )
        .bind(requestId)
        .first<{
          id: string;
          mentor_id: string;
          mentor_username: string;
          learner_id: string;
          learner_username: string;
          topic: string;
          goals_summary: string;
          status: string;
          created_at: string;
        }>();
      if (!existing || existing.mentor_id !== auth.user.id) {
        return jsonResponse({ error: 'Mentorship request not found.' }, 404, request, env, { noStore: true });
      }
      if (existing.status !== 'pending') {
        return jsonResponse({ error: 'This mentorship request has already been resolved.' }, 409, request, env, { noStore: true });
      }
      const respondedAt = new Date().toISOString();
      const updateResult = await env.DB.prepare(
        "UPDATE mentorship_requests SET status = ?, responded_at = ? WHERE id = ? AND status = 'pending'"
      )
        .bind(nextStatus, respondedAt, existing.id)
        .run();
      if (Number(updateResult.meta?.changes ?? 0) !== 1) {
        return jsonResponse({ error: 'This mentorship request has already been resolved.' }, 409, request, env, { noStore: true });
      }
      return jsonResponse(
        {
          request: {
            id: existing.id,
            mentorId: existing.mentor_id,
            mentorUsername: existing.mentor_username,
            learnerId: existing.learner_id,
            learnerUsername: existing.learner_username,
            topic: existing.topic,
            goalsSummary: existing.goals_summary,
            status: nextStatus,
            createdAt: existing.created_at,
            respondedAt,
          },
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      }
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Workstream 3: Organizations (migration 0009_v3_orgs_opportunities.sql)
  // -------------------------------------------------------------------------
  if (pathname === '/api/organizations' && method === 'GET') {
    const viewer = getOptionalUser ? await getOptionalUser() : null;
    try {
      let rows: Array<{
        id: string;
        slug: string;
        name: string;
        org_type: string;
        description: string;
        website_url: string | null;
        visibility: string;
        onboarding_guide: string;
        created_at: string;
        member_count: number;
        team_count: number;
      }>;
      if (viewer && isAdminOrMod(viewer)) {
        const res = await env.DB.prepare(
          `SELECT o.id, o.slug, o.name, o.org_type, o.description, o.website_url,
                  o.visibility, o.onboarding_guide, o.created_at,
                  (SELECT COUNT(*) FROM organization_members om WHERE om.organization_id = o.id AND om.status = 'active') AS member_count,
                  (SELECT COUNT(*) FROM organization_teams ot WHERE ot.organization_id = o.id) AS team_count
           FROM organizations o
           ORDER BY o.created_at DESC
           LIMIT 100`
        ).all<typeof rows[number]>();
        rows = res.results ?? [];
      } else if (viewer) {
        const res = await env.DB.prepare(
          `SELECT o.id, o.slug, o.name, o.org_type, o.description, o.website_url,
                  o.visibility, o.onboarding_guide, o.created_at,
                  (SELECT COUNT(*) FROM organization_members om WHERE om.organization_id = o.id AND om.status = 'active') AS member_count,
                  (SELECT COUNT(*) FROM organization_teams ot WHERE ot.organization_id = o.id) AS team_count
           FROM organizations o
           WHERE o.visibility = 'public'
              OR EXISTS (
                SELECT 1 FROM organization_members vm
                WHERE vm.organization_id = o.id AND vm.user_id = ? AND vm.status = 'active'
              )
           ORDER BY o.created_at DESC
           LIMIT 100`
        )
          .bind(viewer.id)
          .all<typeof rows[number]>();
        rows = res.results ?? [];
      } else {
        const res = await env.DB.prepare(
          `SELECT o.id, o.slug, o.name, o.org_type, o.description, o.website_url,
                  o.visibility, o.onboarding_guide, o.created_at,
                  (SELECT COUNT(*) FROM organization_members om WHERE om.organization_id = o.id AND om.status = 'active') AS member_count,
                  (SELECT COUNT(*) FROM organization_teams ot WHERE ot.organization_id = o.id) AS team_count
           FROM organizations o
           WHERE o.visibility = 'public'
           ORDER BY o.created_at DESC
           LIMIT 100`
        ).all<typeof rows[number]>();
        rows = res.results ?? [];
      }
      return jsonResponse(
        {
          organizations: rows.map((o) => ({
            id: o.id,
            slug: o.slug,
            name: o.name,
            orgType: o.org_type,
            description: o.description,
            websiteUrl: o.website_url,
            visibility: o.visibility,
            onboardingGuide: o.onboarding_guide,
            createdAt: o.created_at,
            memberCount: Number(o.member_count ?? 0),
            teamCount: Number(o.team_count ?? 0),
          })),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/organizations' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{
      name?: string;
      orgType?: string;
      description?: string;
      visibility?: string;
      onboardingGuide?: string;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const name = String(body.data?.name ?? '').trim();
    if (name.length < 2 || name.length > 80) {
      return jsonResponse({ error: 'Organization name must be between 2 and 80 characters.' }, 400, request, env, {
        noStore: true,
      });
    }
    const orgType = VALID_ORG_TYPES.has(String(body.data?.orgType ?? '')) ? String(body.data?.orgType) : 'open_source';
    const visibility = body.data?.visibility === 'private' ? 'private' : 'public';
    const description = String(body.data?.description ?? '').trim().slice(0, 800);
    const onboardingGuide = String(body.data?.onboardingGuide ?? '').trim().slice(0, 1500);

    try {
      const baseSlug = slugifyOrgName(name);
      const existingSlug = await env.DB.prepare('SELECT id FROM organizations WHERE slug = ?')
        .bind(baseSlug)
        .first<{ id: string }>();
      const slug = existingSlug ? `${baseSlug}-${crypto.randomUUID().slice(0, 5)}` : baseSlug;
      const id = `org-${crypto.randomUUID()}`;
      const memberId = `omem-${crypto.randomUUID()}`;
      const now = new Date().toISOString();

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO organizations (
             id, slug, name, org_type, description, website_url, visibility,
             onboarding_guide, created_by_user_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
        ).bind(id, slug, name, orgType, description, visibility, onboardingGuide, auth.user.id, now, now),
        env.DB.prepare(
          `INSERT INTO organization_members (id, organization_id, user_id, role, status, joined_at)
           VALUES (?, ?, ?, 'owner', 'active', ?)`
        ).bind(memberId, id, auth.user.id, now),
      ]);
      await writeAuditLog(env.DB, auth.user.id, 'organization.created', 'organization', id);
      return jsonResponse(
        {
          organization: {
            id,
            slug,
            name,
            orgType,
            description,
            websiteUrl: null,
            visibility,
            onboardingGuide,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      }
      throw err;
    }
  }

  const orgAnnouncementsMatch = /^\/api\/organizations\/([^/]+)\/announcements$/.exec(pathname);
  if (orgAnnouncementsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const slug = decodeURIComponent(orgAnnouncementsMatch[1]);
    const body = await readJsonBody<{ title?: string; body?: string; visibility?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const title = String(body.data?.title ?? '').trim().slice(0, 140);
    const messageBody = String(body.data?.body ?? '').trim().slice(0, 2000);
    if (title.length < 3 || messageBody.length < 5) {
      return jsonResponse({ error: 'Provide an announcement title and message.' }, 400, request, env, { noStore: true });
    }
    try {
      const org = await env.DB.prepare('SELECT id FROM organizations WHERE slug = ?')
        .bind(slug)
        .first<{ id: string }>();
      if (!org) {
        return jsonResponse({ error: 'Organization not found.' }, 404, request, env, { noStore: true });
      }
      const member = await env.DB.prepare(
        "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'"
      )
        .bind(org.id, auth.user.id)
        .first<{ role: string }>();
      if (!canManageOrgRole(member?.role) && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only organization owners or admins can post announcements.' }, 403, request, env, {
          noStore: true,
        });
      }
      const id = `oann-${crypto.randomUUID()}`;
      const visibility = body.data?.visibility === 'public' ? 'public' : 'members';
      const createdAt = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO organization_announcements (id, organization_id, author_id, title, body, visibility, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, org.id, auth.user.id, title, messageBody, visibility, createdAt)
        .run();
      return jsonResponse(
        {
          announcement: {
            id,
            organizationId: org.id,
            authorUsername: auth.user.username,
            title,
            body: messageBody,
            visibility,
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
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      }
      throw err;
    }
  }

  const orgDetailMatch = /^\/api\/organizations\/([^/]+)$/.exec(pathname);
  if (orgDetailMatch && method === 'GET') {
    const slug = decodeURIComponent(orgDetailMatch[1]);
    const viewer = getOptionalUser ? await getOptionalUser() : null;
    try {
      const org = await env.DB.prepare(
        `SELECT id, slug, name, org_type, description, website_url, visibility, onboarding_guide, created_at
         FROM organizations WHERE slug = ?`
      )
        .bind(slug)
        .first<{
          id: string;
          slug: string;
          name: string;
          org_type: string;
          description: string;
          website_url: string | null;
          visibility: string;
          onboarding_guide: string;
          created_at: string;
        }>();
      if (!org) {
        return jsonResponse({ error: 'Organization not found.' }, 404, request, env, { noStore: true });
      }
      let viewerRole: string | null = null;
      if (viewer) {
        const membership = await env.DB.prepare(
          "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'"
        )
          .bind(org.id, viewer.id)
          .first<{ role: string }>();
        viewerRole = membership?.role ?? null;
      }
      if (org.visibility === 'private' && !viewerRole && !(viewer && isAdminOrMod(viewer))) {
        return jsonResponse({ error: 'This organization is private.' }, 403, request, env, { noStore: true });
      }
      const [membersRes, teamsRes, announcementsRes, projectsRes, oppCountRow] = await Promise.all([
        env.DB.prepare(
          `SELECT om.organization_id, om.user_id, u.username, u.display_name, om.role, om.joined_at
           FROM organization_members om
           INNER JOIN users u ON u.id = om.user_id
           WHERE om.organization_id = ? AND om.status = 'active'
           ORDER BY om.joined_at ASC`
        )
          .bind(org.id)
          .all<{
            organization_id: string;
            user_id: string;
            username: string;
            display_name: string;
            role: string;
            joined_at: string;
          }>(),
        env.DB.prepare(
          'SELECT id, organization_id, name, description, created_at FROM organization_teams WHERE organization_id = ? ORDER BY created_at ASC'
        )
          .bind(org.id)
          .all<{ id: string; organization_id: string; name: string; description: string; created_at: string }>(),
        env.DB.prepare(
          `SELECT oa.id, oa.organization_id, u.username AS author_username, oa.title, oa.body, oa.visibility, oa.created_at
           FROM organization_announcements oa
           LEFT JOIN users u ON u.id = oa.author_id
           WHERE oa.organization_id = ? ${viewerRole || (viewer && isAdminOrMod(viewer)) ? '' : "AND oa.visibility = 'public'"}
           ORDER BY oa.created_at DESC
           LIMIT 50`
        )
          .bind(org.id)
          .all<{
            id: string;
            organization_id: string;
            author_username: string | null;
            title: string;
            body: string;
            visibility: string;
            created_at: string;
          }>(),
        env.DB.prepare(
          `SELECT p.slug, p.name, p.short_description, p.maturity_level, p.archived_at,
                  (SELECT COUNT(*) FROM project_tasks t WHERE t.project_id = p.id AND t.status != 'completed') AS open_tasks_count,
                  (SELECT COUNT(*) FROM project_members pm WHERE pm.project_id = p.id AND pm.membership_status = 'active') AS contributors_count
           FROM organization_projects op
           INNER JOIN projects p ON p.id = op.project_id
           WHERE op.organization_id = ?
             AND p.is_draft = 0
             AND p.archived_at IS NULL
             AND (p.visibility = 'public' OR ? = 1)`
        )
          .bind(
            org.id,
            Boolean(viewerRole || (viewer && isAdminOrMod(viewer))) ? 1 : 0,
          )
          .all<{
            slug: string;
            name: string;
            short_description: string;
            maturity_level: string;
            archived_at: string | null;
            open_tasks_count: number;
            contributors_count: number;
          }>(),
        env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM opportunities WHERE organization_id = ? AND status = 'published'"
        )
          .bind(org.id)
          .first<{ cnt: number }>(),
      ]);

      const members = (membersRes.results ?? []).map((m) => ({
        organizationId: m.organization_id,
        userId: m.user_id,
        username: m.username,
        displayName: m.display_name,
        role: m.role,
        joinedAt: m.joined_at,
      }));
      const teams = (teamsRes.results ?? []).map((t) => ({
        id: t.id,
        organizationId: t.organization_id,
        name: t.name,
        description: t.description,
        createdAt: t.created_at,
      }));
      const projects = (projectsRes.results ?? []).map((p) => ({
        slug: p.slug,
        name: p.name,
        shortDescription: p.short_description,
        maturity: p.maturity_level,
        openTasksCount: Number(p.open_tasks_count ?? 0),
        contributorsCount: Number(p.contributors_count ?? 0),
        archivedAt: p.archived_at,
      }));

      return jsonResponse(
        {
          organization: {
            id: org.id,
            slug: org.slug,
            name: org.name,
            orgType: org.org_type,
            description: org.description,
            websiteUrl: org.website_url,
            visibility: org.visibility,
            onboardingGuide: org.onboarding_guide,
            createdAt: org.created_at,
          },
          viewerRole,
          members,
          teams,
          announcements: (announcementsRes.results ?? []).map((a) => ({
            id: a.id,
            organizationId: a.organization_id,
            authorUsername: a.author_username ?? 'former-member',
            title: a.title,
            body: a.body,
            visibility: a.visibility,
            createdAt: a.created_at,
          })),
          projectSlugs: projects.map((p) => p.slug),
          projects,
          analytics: {
            memberCount: members.length,
            teamCount: teams.length,
            projectCount: projects.length,
            openTasks: projects.reduce((sum, p) => sum + p.openTasksCount, 0),
            publishedOpportunities: Number(oppCountRow?.cnt ?? 0),
          },
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      }
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Workstream 4: Opportunities (migration 0009_v3_orgs_opportunities.sql)
  // -------------------------------------------------------------------------
  if (pathname === '/api/opportunities' && method === 'GET') {
    const comp = (url.searchParams.get('compensation') ?? 'all').trim();
    const projectSlug = (url.searchParams.get('projectSlug') ?? '').trim().toLowerCase();
    try {
      const conditions: string[] = ["o.status = 'published'"];
      const params: unknown[] = [];
      if (comp !== 'all' && VALID_COMP_TYPES.has(comp)) {
        conditions.push('o.compensation_type = ?');
        params.push(comp);
      }
      if (projectSlug) {
        conditions.push('LOWER(p.slug) = ?');
        params.push(projectSlug);
      }
      const rows = await env.DB.prepare(
        `SELECT o.id, o.organization_id, p.slug AS project_slug, o.created_by_user_id,
                o.title, o.role_title, o.compensation_type, o.compensation_summary,
                o.description, o.required_skills_json, o.eligibility,
                o.availability_expectation, o.deadline_date, o.status, o.created_at
         FROM opportunities o
         LEFT JOIN projects p ON p.id = o.project_id
         LEFT JOIN organizations org ON org.id = o.organization_id
         WHERE ${conditions.join(' AND ')}
           AND (o.project_id IS NULL OR (p.is_draft = 0 AND p.archived_at IS NULL))
           AND (o.organization_id IS NULL OR org.visibility = 'public')
         ORDER BY o.created_at DESC
         LIMIT 100`
      )
        .bind(...params)
        .all<{
          id: string;
          organization_id: string | null;
          project_slug: string | null;
          created_by_user_id: string | null;
          title: string;
          role_title: string;
          compensation_type: string;
          compensation_summary: string;
          description: string;
          required_skills_json: string;
          eligibility: string;
          availability_expectation: string;
          deadline_date: string | null;
          status: string;
          created_at: string;
        }>();
      return jsonResponse(
        {
          opportunities: (rows.results ?? []).map((o) => ({
            id: o.id,
            organizationId: o.organization_id,
            projectSlug: o.project_slug,
            createdByUserId: o.created_by_user_id,
            title: o.title,
            roleTitle: o.role_title,
            compensationType: o.compensation_type,
            compensationSummary: o.compensation_summary,
            description: o.description,
            requiredSkills: parseStringArrayJson(o.required_skills_json),
            eligibility: o.eligibility,
            availabilityExpectation: o.availability_expectation,
            deadlineDate: o.deadline_date,
            status: o.status,
            createdAt: o.created_at,
          })),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      }
      throw err;
    }
  }

  if (pathname === '/api/opportunities' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{
      title?: string;
      roleTitle?: string;
      compensationType?: string;
      compensationSummary?: string;
      description?: string;
      requiredSkills?: unknown;
      eligibility?: string;
      availabilityExpectation?: string;
      deadlineDate?: string | null;
      projectSlug?: string | null;
      organizationId?: string | null;
      status?: string;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const title = String(body.data?.title ?? '').trim();
    const roleTitle = String(body.data?.roleTitle ?? '').trim();
    const compensationType = String(body.data?.compensationType ?? '');
    const description = String(body.data?.description ?? '').trim();
    if (title.length < 3 || title.length > 120 || roleTitle.length < 2 || roleTitle.length > 80) {
      return jsonResponse({ error: 'Provide a valid title (3-120 chars) and role title (2-80 chars).' }, 400, request, env, {
        noStore: true,
      });
    }
    if (!VALID_COMP_TYPES.has(compensationType)) {
      return jsonResponse({ error: 'Provide a valid compensation type.' }, 400, request, env, { noStore: true });
    }
    if (description.length < 15 || description.length > 3000) {
      return jsonResponse({ error: 'Description must be between 15 and 3000 characters.' }, 400, request, env, {
        noStore: true,
      });
    }
    const status = body.data?.status === 'draft' ? 'draft' : 'published';
    const requiredSkills = Array.isArray(body.data?.requiredSkills)
      ? body.data.requiredSkills
          .map((item) => String(item ?? '').trim())
          .filter((item) => item.length >= 1 && item.length <= 32)
          .slice(0, 12)
      : [];
    const compensationSummary = String(body.data?.compensationSummary ?? '').trim().slice(0, 160);
    const eligibility = String(body.data?.eligibility ?? '').trim().slice(0, 300);
    const availabilityExpectation = String(body.data?.availabilityExpectation ?? '').trim().slice(0, 120);
    const deadlineDate = typeof body.data?.deadlineDate === 'string' && body.data.deadlineDate.trim()
      ? body.data.deadlineDate.trim().slice(0, 32)
      : null;

    try {
      let linkedProjectId: string | null = null;
      let validatedProjectSlug: string | null = null;
      if (typeof body.data?.projectSlug === 'string' && body.data.projectSlug.trim()) {
        const proj = await env.DB.prepare('SELECT id, slug, owner_id FROM projects WHERE slug = ?')
          .bind(body.data.projectSlug.trim().toLowerCase())
          .first<{ id: string; slug: string; owner_id: string }>();
        if (!proj) {
          return jsonResponse({ error: 'Referenced project not found.' }, 404, request, env, { noStore: true });
        }
        const member = proj.owner_id === auth.user.id
          ? { role: 'owner' }
          : await env.DB.prepare(
              "SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active'"
            )
              .bind(proj.id, auth.user.id)
              .first<{ role: string }>();
        if (member?.role !== 'owner' && member?.role !== 'maintainer' && !isAdminOrMod(auth.user)) {
          return jsonResponse(
            { error: 'Only project owners or maintainers can post opportunities linked to that project.' },
            403,
            request,
            env,
            { noStore: true }
          );
        }
        linkedProjectId = proj.id;
        validatedProjectSlug = proj.slug;
      }

      let validatedOrgId: string | null = null;
      if (typeof body.data?.organizationId === 'string' && body.data.organizationId.trim()) {
        const org = await env.DB.prepare('SELECT id FROM organizations WHERE id = ?')
          .bind(body.data.organizationId.trim())
          .first<{ id: string }>();
        if (!org) {
          return jsonResponse({ error: 'Referenced organization not found.' }, 404, request, env, { noStore: true });
        }
        const member = await env.DB.prepare(
          "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'"
        )
          .bind(org.id, auth.user.id)
          .first<{ role: string }>();
        if (!canManageOrgRole(member?.role) && !isAdminOrMod(auth.user)) {
          return jsonResponse(
            { error: 'Only organization owners or admins can post opportunities for that organization.' },
            403,
            request,
            env,
            { noStore: true }
          );
        }
        validatedOrgId = org.id;
      }

      const id = `opp-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO opportunities (
           id, organization_id, project_id, created_by_user_id, title, role_title,
           compensation_type, compensation_summary, description, required_skills_json,
           eligibility, availability_expectation, deadline_date, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id,
          validatedOrgId,
          linkedProjectId,
          auth.user.id,
          title,
          roleTitle,
          compensationType,
          compensationSummary,
          description,
          JSON.stringify(requiredSkills),
          eligibility,
          availabilityExpectation,
          deadlineDate,
          status,
          now,
          now
        )
        .run();
      await writeAuditLog(env.DB, auth.user.id, 'opportunity.created', 'opportunity', id, linkedProjectId);
      return jsonResponse(
        {
          opportunity: {
            id,
            organizationId: validatedOrgId,
            projectSlug: validatedProjectSlug,
            createdByUserId: auth.user.id,
            title,
            roleTitle,
            compensationType,
            compensationSummary,
            description,
            requiredSkills,
            eligibility,
            availabilityExpectation,
            deadlineDate,
            status,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      }
      throw err;
    }
  }

  // --- WORKSTREAM 2 (0008): Learning Plans & Curated Resources ---
  if (pathname === '/api/mentorship/plans' && (method === 'GET' || method === 'POST')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT id, user_id, title, focus_area, milestones_json, progress_percent, updated_at
           FROM learning_plans WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50`
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            plans: (rows.results ?? []).map((r) => {
              let milestones: Array<{ id: string; title: string; completed: boolean }> = [];
              try {
                const parsed = JSON.parse(String(r.milestones_json ?? '[]'));
                if (Array.isArray(parsed)) milestones = parsed;
              } catch {
                milestones = [];
              }
              return {
                id: r.id,
                userId: r.user_id,
                title: r.title,
                focusArea: r.focus_area,
                milestones,
                progressPercent: Number(r.progress_percent ?? 0),
                updatedAt: r.updated_at,
              };
            }),
          },
          200,
          request,
          env,
          { noStore: true }
        );
      }
      const body = await readJsonBody<{ title?: string; focusArea?: string; milestones?: string[] }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const title = String(body.data?.title ?? '').trim().slice(0, 140);
      const focusArea = String(body.data?.focusArea ?? '').trim().slice(0, 80);
      if (title.length < 3 || !focusArea) {
        return jsonResponse({ error: 'Provide a learning plan title and focus area.' }, 400, request, env);
      }
      const milestones = (Array.isArray(body.data?.milestones) ? body.data.milestones : [])
        .map((m) => String(m ?? '').trim().slice(0, 140))
        .filter(Boolean)
        .slice(0, 10)
        .map((m) => ({ id: `lm-${crypto.randomUUID()}`, title: m, completed: false }));
      const progressPercent = computeLearningPlanProgress(milestones);
      const id = `lp-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO learning_plans (id, user_id, title, focus_area, milestones_json, progress_percent, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, auth.user.id, title, focusArea, JSON.stringify(milestones), progressPercent, now, now)
        .run();
      return jsonResponse(
        { plan: { id, userId: auth.user.id, title, focusArea, milestones, progressPercent, updatedAt: now } },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  const toggleMilestoneMatch = /^\/api\/mentorship\/plans\/([^/]+)\/milestones\/([^/]+)\/toggle$/.exec(pathname);
  if (toggleMilestoneMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const planId = decodeURIComponent(toggleMilestoneMatch[1]);
    const msId = decodeURIComponent(toggleMilestoneMatch[2]);
    try {
      const row = await env.DB.prepare(
        `SELECT id, user_id, title, focus_area, milestones_json FROM learning_plans WHERE id = ? AND user_id = ?`
      )
        .bind(planId, auth.user.id)
        .first<{ id: string; user_id: string; title: string; focus_area: string; milestones_json: string }>();
      if (!row) return jsonResponse({ error: 'Learning plan not found.' }, 404, request, env);
      let milestones: Array<{ id: string; title: string; completed: boolean }> = [];
      try {
        const parsed = JSON.parse(row.milestones_json);
        if (Array.isArray(parsed)) milestones = parsed;
      } catch {
        milestones = [];
      }
      const target = milestones.find((m) => m.id === msId);
      if (!target) return jsonResponse({ error: 'Milestone not found.' }, 404, request, env);
      target.completed = !target.completed;
      const progressPercent = computeLearningPlanProgress(milestones);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE learning_plans SET milestones_json = ?, progress_percent = ?, updated_at = ? WHERE id = ? AND user_id = ?`
      )
        .bind(JSON.stringify(milestones), progressPercent, now, row.id, auth.user.id)
        .run();
      return jsonResponse(
        { plan: { id: row.id, userId: row.user_id, title: row.title, focusArea: row.focus_area, milestones, progressPercent, updatedAt: now } },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  if (pathname === '/api/mentorship/resources' && (method === 'GET' || method === 'POST')) {
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT r.id, r.title, r.topic, r.resource_type, r.url, r.difficulty, r.summary, u.username AS submitted_by, r.created_at
           FROM learning_resources r
           LEFT JOIN users u ON u.id = r.submitted_by_user_id
           ORDER BY r.created_at DESC LIMIT 80`
        ).all<Record<string, unknown>>();
        return jsonResponse(
          {
            resources: (rows.results ?? []).map((r) => ({
              id: r.id,
              title: r.title,
              topic: r.topic,
              resourceType: r.resource_type,
              url: r.url,
              difficulty: r.difficulty,
              summary: r.summary,
              submittedBy: r.submitted_by ?? 'member',
              createdAt: r.created_at,
            })),
          },
          200,
          request,
          env
        );
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const body = await readJsonBody<{
        title?: string; topic?: string; resourceType?: string; url?: string; difficulty?: string; summary?: string;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const title = String(body.data?.title ?? '').trim().slice(0, 140);
      const resUrl = String(body.data?.url ?? '').trim();
      const topic = String(body.data?.topic ?? 'general').trim().slice(0, 60) || 'general';
      if (title.length < 3 || !isSafeHttpUrl(resUrl)) {
        return jsonResponse({ error: 'Provide a title and valid http/https URL.' }, 400, request, env);
      }
      const resourceType = ['tutorial', 'article', 'video', 'docs', 'project_path'].includes(String(body.data?.resourceType ?? 'article'))
        ? String(body.data?.resourceType ?? 'article')
        : 'article';
      const difficulty = ['beginner', 'intermediate', 'advanced'].includes(String(body.data?.difficulty ?? 'beginner'))
        ? String(body.data?.difficulty ?? 'beginner')
        : 'beginner';
      const summary = String(body.data?.summary ?? '').trim().slice(0, 400);
      const id = `res-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO learning_resources (id, title, topic, resource_type, url, difficulty, summary, submitted_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, title, topic, resourceType, resUrl, difficulty, summary, auth.user.id, now)
        .run();
      return jsonResponse(
        { resource: { id, title, topic, resourceType, url: resUrl, difficulty, summary, submittedBy: auth.user.username, createdAt: now } },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0008_v3_community_mentorship.sql');
      throw err;
    }
  }

  // --- WORKSTREAM 3 (0009): Organizations Members, Projects & Teams ---
  const orgMembersMatch = /^\/api\/organizations\/([^/]+)\/members$/.exec(pathname);
  if (orgMembersMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const slug = decodeURIComponent(orgMembersMatch[1]).toLowerCase();
    try {
      const org = await env.DB.prepare('SELECT id, name FROM organizations WHERE LOWER(slug) = ?').bind(slug).first<{ id: string; name: string }>();
      if (!org) return jsonResponse({ error: 'Organization not found.' }, 404, request, env);
      const actorMember = await env.DB.prepare(
        `SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'`
      ).bind(org.id, auth.user.id).first<{ role: string }>();
      if (!canManageOrgRole(actorMember?.role) && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only organization owners or admins can add members.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ username?: string; role?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const username = String(body.data?.username ?? '').trim().toLowerCase();
      const target = await env.DB.prepare(
        'SELECT id, username, display_name FROM users WHERE LOWER(username) = ? AND deactivated_at IS NULL'
      ).bind(username).first<{ id: string; username: string; display_name: string }>();
      if (!target) return jsonResponse({ error: 'Developer username not found.' }, 404, request, env);
      const requestedRole = String(body.data?.role ?? 'member') === 'admin' ? 'admin' : 'member';
      const now = new Date().toISOString();
      const existing = await env.DB.prepare(
        'SELECT id, role FROM organization_members WHERE organization_id = ? AND user_id = ?'
      ).bind(org.id, target.id).first<{ id: string; role: string }>();
      if (existing) {
        const nextRole = existing.role === 'owner' ? 'owner' : requestedRole;
        await env.DB.prepare(`UPDATE organization_members SET role = ?, status = 'active' WHERE id = ?`).bind(nextRole, existing.id).run();
        return jsonResponse(
          { member: { organizationId: org.id, userId: target.id, username: target.username, displayName: target.display_name, role: nextRole, joinedAt: now } },
          200, request, env, { noStore: true }
        );
      }
      await env.DB.prepare(
        `INSERT INTO organization_members (id, organization_id, user_id, role, status, joined_at) VALUES (?, ?, ?, ?, 'active', ?)`
      ).bind(`om-${crypto.randomUUID()}`, org.id, target.id, requestedRole, now).run();
      await writeAuditLog(env.DB, auth.user.id, 'organization.member_added', 'organization', org.id);
      return jsonResponse(
        { member: { organizationId: org.id, userId: target.id, username: target.username, displayName: target.display_name, role: requestedRole, joinedAt: now } },
        201, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  const orgProjectsMatch = /^\/api\/organizations\/([^/]+)\/projects$/.exec(pathname);
  if (orgProjectsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const slug = decodeURIComponent(orgProjectsMatch[1]).toLowerCase();
    try {
      const org = await env.DB.prepare('SELECT id FROM organizations WHERE LOWER(slug) = ?').bind(slug).first<{ id: string }>();
      if (!org) return jsonResponse({ error: 'Organization not found.' }, 404, request, env);
      const actorMember = await env.DB.prepare(
        `SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'`
      ).bind(org.id, auth.user.id).first<{ role: string }>();
      if (!canManageOrgRole(actorMember?.role) && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only organization owners or admins can link projects.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ projectSlug?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const projectSlug = String(body.data?.projectSlug ?? '').trim().toLowerCase();
      const proj = await env.DB.prepare(
        'SELECT id, slug, name, short_description, maturity_level, owner_id, archived_at FROM projects WHERE LOWER(slug) = ?'
      ).bind(projectSlug).first<{ id: string; slug: string; name: string; short_description: string; maturity_level: string; owner_id: string; archived_at: string | null }>();
      if (!proj) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
      const projRoleRow = proj.owner_id === auth.user.id
        ? { role: 'owner' }
        : await env.DB.prepare(`SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active'`).bind(proj.id, auth.user.id).first<{ role: string }>();
      if (projRoleRow?.role !== 'owner' && projRoleRow?.role !== 'maintainer' && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'You must be an owner or maintainer of the project to link it.' }, 403, request, env, { noStore: true });
      }
      const existingOrg = await env.DB.prepare('SELECT organization_id FROM organization_projects WHERE project_id = ?').bind(proj.id).first<{ organization_id: string }>();
      if (existingOrg && existingOrg.organization_id !== org.id) {
        return jsonResponse({ error: 'This project is already linked to another organization.' }, 409, request, env);
      }
      if (!existingOrg) {
        await env.DB.prepare(
          `INSERT INTO organization_projects (organization_id, project_id, assigned_by_user_id, assigned_at) VALUES (?, ?, ?, ?)`
        ).bind(org.id, proj.id, auth.user.id, new Date().toISOString()).run();
      }
      await writeAuditLog(env.DB, auth.user.id, 'organization.project_linked', 'organization', org.id, proj.id);
      return jsonResponse(
        {
          projectSlug: proj.slug,
          organizationId: org.id,
          project: { slug: proj.slug, name: proj.name, shortDescription: proj.short_description, maturity: proj.maturity_level, archivedAt: proj.archived_at ?? null },
        },
        201, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  const orgTeamsMatch = /^\/api\/organizations\/([^/]+)\/teams$/.exec(pathname);
  if (orgTeamsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const slug = decodeURIComponent(orgTeamsMatch[1]).toLowerCase();
    try {
      const org = await env.DB.prepare('SELECT id FROM organizations WHERE LOWER(slug) = ?').bind(slug).first<{ id: string }>();
      if (!org) return jsonResponse({ error: 'Organization not found.' }, 404, request, env);
      const actorMember = await env.DB.prepare(
        `SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'`
      ).bind(org.id, auth.user.id).first<{ role: string }>();
      if (!canManageOrgRole(actorMember?.role) && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only organization owners or admins can create teams.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ name?: string; description?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const name = String(body.data?.name ?? '').trim().slice(0, 80);
      if (name.length < 2) return jsonResponse({ error: 'Team name must be at least 2 characters.' }, 400, request, env);
      const description = String(body.data?.description ?? '').trim().slice(0, 400);
      const id = `team-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO organization_teams (id, organization_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)`
      ).bind(id, org.id, name, description, now).run();
      return jsonResponse({ team: { id, organizationId: org.id, name, description, createdAt: now } }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'A team with that name already exists in this organization.' }, 409, request, env);
      throw err;
    }
  }

  // --- WORKSTREAM 4 (0009): Opportunities Management & Consent-Based Talent Discovery ---
  if (pathname === '/api/opportunities/mine' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        `SELECT o.*, p.slug AS project_slug,
                (SELECT COUNT(*) FROM opportunity_applications a WHERE a.opportunity_id = o.id) AS applications_count
         FROM opportunities o
         LEFT JOIN projects p ON p.id = o.project_id
         WHERE o.created_by_user_id = ?
         ORDER BY o.created_at DESC LIMIT 60`
      ).bind(auth.user.id).all<Record<string, unknown>>();
      return jsonResponse(
        {
          opportunities: (rows.results ?? []).map((r) => ({
            id: r.id,
            organizationId: r.organization_id ?? null,
            projectSlug: r.project_slug ?? null,
            createdByUserId: r.created_by_user_id,
            title: r.title,
            roleTitle: r.role_title,
            compensationType: r.compensation_type,
            compensationSummary: r.compensation_summary,
            description: r.description,
            requiredSkills: parseStringArrayJson(r.required_skills_json),
            eligibility: r.eligibility,
            availabilityExpectation: r.availability_expectation,
            deadlineDate: r.deadline_date ?? null,
            status: r.status,
            applicationsCount: Number(r.applications_count ?? 0),
            createdAt: r.created_at,
          })),
        },
        200, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  if (pathname === '/api/opportunities/applications/mine' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        `SELECT a.*, o.title AS opportunity_title, o.role_title, o.status AS opportunity_status
         FROM opportunity_applications a
         JOIN opportunities o ON o.id = a.opportunity_id
         WHERE a.applicant_user_id = ?
         ORDER BY a.created_at DESC LIMIT 60`
      ).bind(auth.user.id).all<Record<string, unknown>>();
      return jsonResponse(
        {
          applications: (rows.results ?? []).map((r) => ({
            id: r.id,
            opportunityId: r.opportunity_id,
            opportunityTitle: r.opportunity_title,
            roleTitle: r.role_title,
            opportunityStatus: r.opportunity_status,
            coverNote: r.cover_note,
            evidenceSummary: r.evidence_summary,
            status: r.status,
            shortlisted: Boolean(r.shortlisted),
            reviewerFeedback: r.reviewer_feedback,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          })),
        },
        200, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  const oppStatusMatch = /^\/api\/opportunities\/([^/]+)\/status$/.exec(pathname);
  if (oppStatusMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const oppId = decodeURIComponent(oppStatusMatch[1]);
    try {
      const opp = await env.DB.prepare('SELECT id, organization_id, created_by_user_id, status FROM opportunities WHERE id = ?')
        .bind(oppId).first<{ id: string; organization_id: string | null; created_by_user_id: string; status: OpportunityStatus }>();
      if (!opp) return jsonResponse({ error: 'Opportunity not found.' }, 404, request, env);
      const orgRole = opp.organization_id
        ? (await env.DB.prepare(`SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'`).bind(opp.organization_id, auth.user.id).first<{ role: string }>())?.role
        : null;
      if (opp.created_by_user_id !== auth.user.id && !canManageOrgRole(orgRole) && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only the opportunity owner can change its status.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ status?: OpportunityStatus }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const nextStatus = body.data?.status;
      if (!nextStatus || !['draft', 'published', 'paused', 'closed', 'archived'].includes(nextStatus)) {
        return jsonResponse({ error: 'Invalid status.' }, 400, request, env);
      }
      if (!canTransitionOpportunityStatus(opp.status, nextStatus)) {
        return jsonResponse({ error: `Cannot transition opportunity from ${opp.status} to ${nextStatus}.` }, 409, request, env);
      }
      await env.DB.prepare('UPDATE opportunities SET status = ?, updated_at = ? WHERE id = ?')
        .bind(nextStatus, new Date().toISOString(), opp.id).run();
      await writeAuditLog(env.DB, auth.user.id, `opportunity.status_${nextStatus}`, 'opportunity', opp.id);
      return jsonResponse({ opportunity: { id: opp.id, status: nextStatus } }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  const oppApplyMatch = /^\/api\/opportunities\/([^/]+)\/apply$/.exec(pathname);
  if (oppApplyMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const oppId = decodeURIComponent(oppApplyMatch[1]);
    try {
      const opp = await env.DB.prepare(
        `SELECT o.id, o.title, o.status, o.organization_id, o.project_id,
                p.is_draft AS project_is_draft, p.archived_at AS project_archived_at,
                org.visibility AS organization_visibility
         FROM opportunities o
         LEFT JOIN projects p ON p.id = o.project_id
         LEFT JOIN organizations org ON org.id = o.organization_id
         WHERE o.id = ?`,
      ).bind(oppId).first<{
        id: string;
        title: string;
        status: string;
        organization_id: string | null;
        project_id: string | null;
        project_is_draft: number | null;
        project_archived_at: string | null;
        organization_visibility: string | null;
      }>();
      if (
        !opp ||
        opp.status !== 'published' ||
        (opp.project_id !== null && (opp.project_is_draft !== 0 || opp.project_archived_at !== null)) ||
        (opp.organization_id !== null && opp.organization_visibility !== 'public')
      ) {
        return jsonResponse({ error: 'Opportunity is not accepting applications.' }, 404, request, env);
      }
      const body = await readJsonBody<{ coverNote?: string; evidenceSummary?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const coverNote = String(body.data?.coverNote ?? '').trim().slice(0, 2000);
      if (coverNote.length < 10) {
        return jsonResponse({ error: 'Provide a short note (at least 10 characters).' }, 400, request, env);
      }
      const evidenceSummary = String(body.data?.evidenceSummary ?? '').trim().slice(0, 600);
      const id = `app-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO opportunity_applications (id, opportunity_id, applicant_user_id, cover_note, evidence_summary, status, shortlisted, reviewer_feedback, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'submitted', 0, '', ?, ?)`
      ).bind(id, opp.id, auth.user.id, coverNote, evidenceSummary, now, now).run();
      return jsonResponse(
        {
          application: {
            id, opportunityId: opp.id, applicantUserId: auth.user.id, applicantUsername: auth.user.username,
            applicantDisplayName: auth.user.display_name, coverNote, evidenceSummary,
            status: 'submitted', shortlisted: false, reviewerFeedback: '', createdAt: now, updatedAt: now,
          },
        },
        201, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'You have already applied to this opportunity.' }, 409, request, env);
      throw err;
    }
  }

  const oppAppsMatch = /^\/api\/opportunities\/([^/]+)\/applications$/.exec(pathname);
  if (oppAppsMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const oppId = decodeURIComponent(oppAppsMatch[1]);
    try {
      const opp = await env.DB.prepare('SELECT id, organization_id, created_by_user_id FROM opportunities WHERE id = ?')
        .bind(oppId).first<{ id: string; organization_id: string | null; created_by_user_id: string }>();
      if (!opp) return jsonResponse({ error: 'Opportunity not found.' }, 404, request, env);
      const orgRole = opp.organization_id
        ? (await env.DB.prepare(`SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'`).bind(opp.organization_id, auth.user.id).first<{ role: string }>())?.role
        : null;
      const canViewAll = opp.created_by_user_id === auth.user.id || canManageOrgRole(orgRole) || isAdminOrMod(auth.user);
      const rows = canViewAll
        ? await env.DB.prepare(
            `SELECT a.*, u.username, u.display_name FROM opportunity_applications a JOIN users u ON u.id = a.applicant_user_id WHERE a.opportunity_id = ? ORDER BY a.created_at DESC`
          ).bind(opp.id).all<Record<string, unknown>>()
        : await env.DB.prepare(
            `SELECT a.*, u.username, u.display_name FROM opportunity_applications a JOIN users u ON u.id = a.applicant_user_id WHERE a.opportunity_id = ? AND a.applicant_user_id = ? ORDER BY a.created_at DESC`
          ).bind(opp.id, auth.user.id).all<Record<string, unknown>>();
      return jsonResponse(
        {
          applications: (rows.results ?? []).map((r) => ({
            id: r.id, opportunityId: r.opportunity_id, applicantUserId: r.applicant_user_id,
            applicantUsername: r.username, applicantDisplayName: r.display_name,
            coverNote: r.cover_note, evidenceSummary: r.evidence_summary, status: r.status,
            shortlisted: Boolean(r.shortlisted), reviewerFeedback: r.reviewer_feedback,
            createdAt: r.created_at, updatedAt: r.updated_at,
          })),
        },
        200, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  const oppAppItemMatch = /^\/api\/opportunities\/([^/]+)\/applications\/([^/]+)$/.exec(pathname);
  if (oppAppItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const oppId = decodeURIComponent(oppAppItemMatch[1]);
    const appId = decodeURIComponent(oppAppItemMatch[2]);
    try {
      const app = await env.DB.prepare('SELECT id, applicant_user_id FROM opportunity_applications WHERE id = ? AND opportunity_id = ?')
        .bind(appId, oppId).first<{ id: string; applicant_user_id: string }>();
      if (!app) return jsonResponse({ error: 'Application not found.' }, 404, request, env);
      if (app.applicant_user_id !== auth.user.id) {
        return jsonResponse({ error: 'You can only withdraw your own application.' }, 403, request, env, { noStore: true });
      }
      await env.DB.prepare(`UPDATE opportunity_applications SET status = 'withdrawn', updated_at = ? WHERE id = ?`)
        .bind(new Date().toISOString(), app.id).run();
      return jsonResponse({ ok: true, id: app.id, status: 'withdrawn' }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  const oppAppReviewMatch = /^\/api\/opportunities\/([^/]+)\/applications\/([^/]+)\/review$/.exec(pathname);
  if (oppAppReviewMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const oppId = decodeURIComponent(oppAppReviewMatch[1]);
    const appId = decodeURIComponent(oppAppReviewMatch[2]);
    try {
      const opp = await env.DB.prepare('SELECT id, organization_id, project_id, created_by_user_id FROM opportunities WHERE id = ?')
        .bind(oppId).first<{ id: string; organization_id: string | null; project_id: string | null; created_by_user_id: string }>();
      if (!opp) return jsonResponse({ error: 'Opportunity not found.' }, 404, request, env);
      const orgRole = opp.organization_id
        ? (await env.DB.prepare(`SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active'`).bind(opp.organization_id, auth.user.id).first<{ role: string }>())?.role
        : null;
      if (opp.created_by_user_id !== auth.user.id && !canManageOrgRole(orgRole) && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only the opportunity owner or org manager can review applications.' }, 403, request, env, { noStore: true });
      }
      const app = await env.DB.prepare('SELECT id, applicant_user_id FROM opportunity_applications WHERE id = ? AND opportunity_id = ?')
        .bind(appId, opp.id).first<{ id: string; applicant_user_id: string }>();
      if (!app) return jsonResponse({ error: 'Application not found.' }, 404, request, env);
      const body = await readJsonBody<{ status?: string; reviewerFeedback?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const rawStatus = String(body.data?.status ?? '');
      // Map UI status aliases to D1 CHECK constraint ('submitted'|'reviewing'|'interview'|'accepted'|'declined'|'withdrawn')
      const dbStatus = rawStatus === 'shortlisted' ? 'reviewing' : rawStatus === 'rejected' ? 'declined' : rawStatus;
      if (!['reviewing', 'interview', 'accepted', 'declined'].includes(dbStatus)) {
        return jsonResponse({ error: 'Choose shortlisted, accepted, or rejected.' }, 400, request, env);
      }
      const shortlisted = rawStatus === 'shortlisted' || dbStatus === 'accepted' ? 1 : 0;
      const feedback = String(body.data?.reviewerFeedback ?? '').trim().slice(0, 600);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE opportunity_applications SET status = ?, shortlisted = ?, reviewer_feedback = ?, reviewed_by_user_id = ?, updated_at = ? WHERE id = ?`
      ).bind(dbStatus, shortlisted, feedback, auth.user.id, now, app.id).run();
      await writeAuditLog(env.DB, auth.user.id, `opportunity.application_${dbStatus}`, 'application', app.id);
      return jsonResponse({ application: { id: app.id, status: dbStatus, shortlisted: Boolean(shortlisted), reviewerFeedback: feedback, updatedAt: now } }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  if (pathname === '/api/talent/preferences' && (method === 'GET' || method === 'PUT')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      if (method === 'GET') {
        const row = await env.DB.prepare('SELECT * FROM talent_discovery_opt_in WHERE user_id = ?')
          .bind(auth.user.id).first<Record<string, unknown>>();
        return jsonResponse(
          {
            preferences: row
              ? {
                  userId: auth.user.id,
                  discoverable: Boolean(row.discoverable),
                  desiredRoles: parseStringArrayJson(row.desired_roles_json),
                  compensationPreferences: parseStringArrayJson(row.compensation_preferences_json),
                  showVerifiedOnly: Boolean(row.show_verified_only),
                  updatedAt: row.updated_at,
                }
              : {
                  userId: auth.user.id,
                  discoverable: false,
                  desiredRoles: [],
                  compensationPreferences: [],
                  showVerifiedOnly: false,
                  updatedAt: new Date().toISOString(),
                },
          },
          200, request, env, { noStore: true }
        );
      }
      const body = await readJsonBody<{ discoverable?: boolean; desiredRoles?: string[]; compensationPreferences?: string[]; showVerifiedOnly?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const discoverable = body.data?.discoverable ? 1 : 0;
      const desiredRoles = (Array.isArray(body.data?.desiredRoles) ? body.data.desiredRoles : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 8);
      const compPrefs = (Array.isArray(body.data?.compensationPreferences) ? body.data.compensationPreferences : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 5);
      const showVerifiedOnly = body.data?.showVerifiedOnly ? 1 : 0;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO talent_discovery_opt_in (user_id, discoverable, desired_roles_json, compensation_preferences_json, show_verified_only, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET discoverable = excluded.discoverable, desired_roles_json = excluded.desired_roles_json, compensation_preferences_json = excluded.compensation_preferences_json, show_verified_only = excluded.show_verified_only, updated_at = excluded.updated_at`
      ).bind(auth.user.id, discoverable, JSON.stringify(desiredRoles), JSON.stringify(compPrefs), showVerifiedOnly, now).run();
      return jsonResponse(
        {
          preferences: {
            userId: auth.user.id, discoverable: Boolean(discoverable), desiredRoles,
            compensationPreferences: compPrefs, showVerifiedOnly: Boolean(showVerifiedOnly), updatedAt: now,
          },
        },
        200, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  if (pathname === '/api/talent/discover' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const skillFilter = (url.searchParams.get('skill') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const rows = await env.DB.prepare(
        `SELECT t.user_id, t.desired_roles_json, u.username, u.display_name, u.availability, u.skills_json,
                (SELECT COUNT(*) FROM contributions c WHERE c.user_id = u.id AND c.verification_status = 'maintainer_approved') AS verified_count
         FROM talent_discovery_opt_in t
         JOIN users u ON u.id = t.user_id
         WHERE t.discoverable = 1 AND u.deactivated_at IS NULL
         LIMIT 60`
      ).all<Record<string, unknown>>();
      const developers = (rows.results ?? [])
        .map((r) => {
          const skills = parseStringArrayJson(r.skills_json);
          const verifiedContributions = Number(r.verified_count ?? 0);
          const match = explainTalentMatch({ requiredSkills: skillFilter, declaredSkills: skills, verifiedContributionCount: verifiedContributions });
          return {
            username: r.username,
            displayName: r.display_name,
            skills,
            desiredRoles: parseStringArrayJson(r.desired_roles_json),
            availability: r.availability,
            verifiedContributions,
            matchExplanation: match.explanation,
            score: match.score,
          };
        })
        .sort((a, b) => b.score - a.score);
      return jsonResponse({ developers, note: 'Only developers who explicitly opted into talent discovery appear here.' }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0009_v3_orgs_opportunities.sql');
      throw err;
    }
  }

  // --- WORKSTREAM 6 (0010): Scoped Hashed API Keys ---
  if (pathname === '/api/api-keys' && (method === 'GET' || method === 'POST')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT id, user_id, label, key_prefix, scopes_json, last_used_at, expires_at, revoked_at, created_at
           FROM api_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`
        ).bind(auth.user.id).all<Record<string, unknown>>();
        return jsonResponse(
          {
            allowedScopes: ALLOWED_API_KEY_SCOPES,
            keys: (rows.results ?? []).map((r) => ({
              id: r.id, userId: r.user_id, label: r.label, keyPrefix: r.key_prefix,
              scopes: parseStringArrayJson(r.scopes_json), lastUsedAt: r.last_used_at ?? null,
              expiresAt: r.expires_at ?? null, revokedAt: r.revoked_at ?? null, createdAt: r.created_at,
            })),
          },
          200, request, env, { noStore: true }
        );
      }
      const body = await readJsonBody<{ label?: string; scopes?: string[] }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const label = String(body.data?.label ?? '').trim();
      if (label.length < 2 || label.length > 64) {
        return jsonResponse({ error: 'Provide a label between 2 and 64 characters.' }, 400, request, env);
      }
      const requestedScopes = Array.isArray(body.data?.scopes)
        ? body.data.scopes.filter((s) => ALLOWED_API_KEY_SCOPES.includes(String(s) as (typeof ALLOWED_API_KEY_SCOPES)[number]))
        : ['read:projects'];
      const scopes = requestedScopes.length > 0 ? requestedScopes : ['read:projects'];
      const rawBytes = new Uint8Array(24);
      crypto.getRandomValues(rawBytes);
      const plaintextKey = `dwk_${bytesToBase64Url(rawBytes)}`;
      const keyPrefix = plaintextKey.slice(0, 12);
      const keyHash = await sha256Hex(plaintextKey);
      const id = `ak-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO api_keys (id, user_id, label, key_prefix, key_hash, scopes_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, auth.user.id, label, keyPrefix, keyHash, JSON.stringify(scopes), now).run();
      await writeAuditLog(env.DB, auth.user.id, 'api_key.created', 'api_key', id);
      return jsonResponse(
        {
          key: { id, userId: auth.user.id, label, keyPrefix, scopes, revokedAt: null, createdAt: now },
          plaintextKeyOnce: plaintextKey,
          warning: 'Copy this key now. Only its SHA-256 hash is stored and it cannot be shown again.',
        },
        201, request, env, { noStore: true }
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      throw err;
    }
  }

  const apiKeyItemMatch = /^\/api\/api-keys\/([^/]+)$/.exec(pathname);
  if (apiKeyItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const keyId = decodeURIComponent(apiKeyItemMatch[1]);
    try {
      const revokedAt = new Date().toISOString();
      const res = await env.DB.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ?')
        .bind(revokedAt, keyId, auth.user.id).run();
      if (!Number(res.meta?.changes ?? 0)) {
        return jsonResponse({ error: 'API key not found.' }, 404, request, env);
      }
      await writeAuditLog(env.DB, auth.user.id, 'api_key.revoked', 'api_key', keyId);
      return jsonResponse({ ok: true, revokedAt }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      throw err;
    }
  }

  // Project automations (migration 0010): persisted rules and explicitly non-executing dry runs.
  const projectAutomationsMatch = /^\/api\/projects\/([^/]+)\/automations$/.exec(pathname);
  const automationDryRunMatch = /^\/api\/projects\/([^/]+)\/automations\/([^/]+)\/dry-run$/.exec(pathname);
  const automationDeleteMatch = /^\/api\/projects\/([^/]+)\/automations\/([^/]+)$/.exec(pathname);

  if ((projectAutomationsMatch && (method === 'GET' || method === 'POST')) ||
      (automationDryRunMatch && method === 'POST') ||
      (automationDeleteMatch && method === 'DELETE')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;

    const projectSlug = decodeURIComponent(
      projectAutomationsMatch?.[1] ?? automationDryRunMatch?.[1] ?? automationDeleteMatch?.[1] ?? '',
    );
    const project = await env.DB.prepare(
      'SELECT id, slug, owner_id FROM projects WHERE slug = ? COLLATE NOCASE',
    ).bind(projectSlug).first<{ id: string; slug: string; owner_id: string }>();
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });

    try {
      const membership = project.owner_id === auth.user.id
        ? { role: 'owner' }
        : await env.DB.prepare(
            "SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active'",
          ).bind(project.id, auth.user.id).first<{ role: string }>();
      const role = membership?.role ?? null;
      const canManage = role === 'owner' || role === 'maintainer';
      const canView = Boolean(role) || isAdminOrMod(auth.user);

      if (projectAutomationsMatch && method === 'GET') {
        if (!canView) {
          return jsonResponse({ error: 'Only project members or administrators can view project automations.' }, 403, request, env, { noStore: true });
        }
        const [rules, executions] = await Promise.all([
          env.DB.prepare(
            'SELECT id, project_id, name, trigger_event, action_type, config_json, is_enabled, require_confirmation, created_by_user_id, created_at, updated_at ' +
            'FROM project_automations WHERE project_id = ? ORDER BY created_at DESC LIMIT 100',
          ).bind(project.id).all<{
            id: string; project_id: string; name: string; trigger_event: string; action_type: string; config_json: string;
            is_enabled: number; require_confirmation: number; created_by_user_id: string | null; created_at: string; updated_at: string;
          }>(),
          env.DB.prepare(
            'SELECT e.id, e.automation_id, e.mode, e.status, e.summary, e.executed_by_user_id, e.executed_at ' +
            'FROM automation_executions e JOIN project_automations a ON a.id = e.automation_id ' +
            'WHERE a.project_id = ? ORDER BY e.executed_at DESC LIMIT 25',
          ).bind(project.id).all<{
            id: string; automation_id: string; mode: string; status: string; summary: string;
            executed_by_user_id: string | null; executed_at: string;
          }>(),
        ]);
        return jsonResponse({
          automations: (rules.results ?? []).map((row) => ({
            id: row.id,
            projectId: row.project_id,
            name: row.name,
            triggerEvent: row.trigger_event,
            actionType: row.action_type,
            config: (() => { try { return JSON.parse(row.config_json) as Record<string, unknown>; } catch { return {}; } })(),
            isEnabled: Number(row.is_enabled) === 1,
            requireConfirmation: Number(row.require_confirmation) === 1,
            createdByUserId: row.created_by_user_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          })),
          executions: (executions.results ?? []).map((row) => ({
            id: row.id,
            automationId: row.automation_id,
            mode: row.mode,
            status: row.status,
            summary: row.summary,
            executedByUserId: row.executed_by_user_id,
            executedAt: row.executed_at,
          })),
        }, 200, request, env, { noStore: true });
      }

      if (projectAutomationsMatch && method === 'POST') {
        if (!canManage) {
          return jsonResponse({ error: 'Only project owners and maintainers can create automations.' }, 403, request, env, { noStore: true });
        }
        const body = await readJsonBody<{
          name?: unknown; triggerEvent?: unknown; actionType?: unknown; config?: unknown;
          isEnabled?: unknown; requireConfirmation?: unknown;
        }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
        const name = typeof body.data?.name === 'string' ? body.data.name.trim() : '';
        if (name.length < 3 || name.length > 80) {
          return jsonResponse({ error: 'Provide an automation name between 3 and 80 characters.' }, 400, request, env, { noStore: true });
        }
        const validTriggers = new Set([
          'task_created', 'task_stalled', 'contribution_submitted',
          'milestone_due_soon', 'project_inactive', 'github_pr_opened',
        ]);
        const validActions = new Set([
          'notify_maintainers', 'post_reminder', 'queue_webhook', 'flag_review_needed',
        ]);
        const triggerEvent = typeof body.data.triggerEvent === 'string'
          ? body.data.triggerEvent : 'contribution_submitted';
        const actionType = typeof body.data.actionType === 'string'
          ? body.data.actionType : 'notify_maintainers';
        if (!validTriggers.has(triggerEvent) || !validActions.has(actionType)) {
          return jsonResponse({ error: 'Choose a supported automation trigger and action.' }, 400, request, env, { noStore: true });
        }
        const config = body.data.config === undefined ? {} : body.data.config;
        if (!config || typeof config !== 'object' || Array.isArray(config)) {
          return jsonResponse({ error: 'Automation config must be a JSON object.' }, 400, request, env, { noStore: true });
        }
        const configJson = JSON.stringify(config);
        if (configJson.length > 8_000) {
          return jsonResponse({ error: 'Automation config must be 8 KB or smaller.' }, 413, request, env, { noStore: true });
        }
        if (body.data.isEnabled !== undefined && typeof body.data.isEnabled !== 'boolean') {
          return jsonResponse({ error: 'isEnabled must be a boolean.' }, 400, request, env, { noStore: true });
        }
        if (body.data.requireConfirmation !== undefined && typeof body.data.requireConfirmation !== 'boolean') {
          return jsonResponse({ error: 'requireConfirmation must be a boolean.' }, 400, request, env, { noStore: true });
        }
        const id = `auto-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          'INSERT INTO project_automations (id, project_id, name, trigger_event, action_type, config_json, is_enabled, require_confirmation, created_by_user_id, created_at, updated_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          id, project.id, name, triggerEvent, actionType, configJson,
          body.data.isEnabled === true ? 1 : 0,
          body.data.requireConfirmation === false ? 0 : 1,
          auth.user.id, now, now,
        ).run();
        await writeAuditLog(env.DB, auth.user.id, 'automation.created', 'automation', id, project.id, { triggerEvent, actionType });
        return jsonResponse({
          automation: {
            id, projectId: project.id, name, triggerEvent, actionType, config,
            isEnabled: body.data.isEnabled === true,
            requireConfirmation: body.data.requireConfirmation !== false,
            createdByUserId: auth.user.id, createdAt: now, updatedAt: now,
          },
        }, 201, request, env, { noStore: true });
      }

      if (automationDryRunMatch && method === 'POST') {
        if (!canManage && !isAdminOrMod(auth.user)) {
          return jsonResponse({ error: 'Only project owners or maintainers can run automation dry runs.' }, 403, request, env, { noStore: true });
        }
        const id = decodeURIComponent(automationDryRunMatch[2]);
        const rule = await env.DB.prepare(
          'SELECT id, name, trigger_event, action_type, is_enabled, require_confirmation ' +
          'FROM project_automations WHERE id = ? AND project_id = ?',
        ).bind(id, project.id).first<{
          id: string; name: string; trigger_event: string; action_type: string; is_enabled: number; require_confirmation: number;
        }>();
        if (!rule) return jsonResponse({ error: 'Automation rule not found.' }, 404, request, env, { noStore: true });
        const sim = simulateAutomationDryRun({
          name: rule.name,
          triggerEvent: rule.trigger_event,
          actionType: rule.action_type,
          isEnabled: Number(rule.is_enabled) === 1,
          requireConfirmation: Number(rule.require_confirmation) === 1,
        });
        const result = {
          id: `aex-${crypto.randomUUID()}`,
          automationId: rule.id,
          mode: 'dry_run',
          status: sim.wouldExecute ? 'simulated' : 'skipped',
          summary: sim.summary,
          executedByUserId: auth.user.id,
          executedAt: new Date().toISOString(),
        };
        await env.DB.prepare(
          'INSERT INTO automation_executions (id, automation_id, mode, status, summary, executed_by_user_id, executed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          result.id, result.automationId, result.mode, result.status, result.summary, auth.user.id, result.executedAt,
        ).run();
        await writeAuditLog(env.DB, auth.user.id, 'automation.dry_run', 'automation', rule.id, project.id, { status: result.status });
        return jsonResponse({ result }, 200, request, env, { noStore: true });
      }

      if (automationDeleteMatch && method === 'DELETE') {
        if (!canManage && !isAdminOrMod(auth.user)) {
          return jsonResponse({ error: 'Only project owners or maintainers can delete automations.' }, 403, request, env, { noStore: true });
        }
        const id = decodeURIComponent(automationDeleteMatch[2]);
        const deleted = await env.DB.prepare(
          'DELETE FROM project_automations WHERE id = ? AND project_id = ?',
        ).bind(id, project.id).run();
        if (!Number(deleted.meta?.changes ?? 0)) {
          return jsonResponse({ error: 'Automation rule not found.' }, 404, request, env, { noStore: true });
        }
        await writeAuditLog(env.DB, auth.user.id, 'automation.deleted', 'automation', id, project.id);
        return jsonResponse({ ok: true, id }, 200, request, env, { noStore: true });
      }
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV3Migration(request, env, '0010_v3_ai_automation_admin.sql');
      throw err;
    }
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
