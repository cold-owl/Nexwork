/**
 * Modular Cloudflare Workers + D1 route handler for Draftwork 2.0 Phases 2–6.
 *
 * - Strictly additive: returns null when a route is not handled here so existing
 *   Worker routes in workers/src/index.ts stay completely unchanged.
 * - Security-first: parameterized SQL, server-side RBAC, HMAC-SHA256 constant-time
 *   webhook verification, and honest 501 unconfigured responses when secrets/R2
 *   or additive D1 migrations (0005–0007) are not yet applied.
 */
import { parseGithubRepoUrl, verifyGithubWebhookSignature } from '../../src/lib/phase4.ts';
import { NON_ENUMERATING_RESET_MESSAGE } from '../../src/lib/phase5.ts';
import { validateAttachmentMeta, validateMermaidSyntax } from '../../src/lib/phase3.ts';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
} from '../../src/lib/phase6.ts';
import { jsonResponse, MAX_JSON_BODY_BYTES, readJsonBody } from './http.ts';
import { toPublicUser, type UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table|no such column/i.test(msg);
}

function unappliedMigrationResponse(request: Request, env: Env, migration: string): Response {
  return jsonResponse(
    {
      error: `This feature requires additive D1 migration ${migration}, which has not been applied to this database yet.`,
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true }
  );
}

export async function handlePhase26WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn
): Promise<Response | null> {
  // Phase 4: GitHub OAuth start (honest unconfigured state)
  if (pathname === '/api/github/oauth/start' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
      return jsonResponse(
        {
          configured: false,
          status: 'unconfigured',
          error: 'GitHub OAuth is not configured on this Worker. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET via wrangler secret put.',
        },
        501,
        request,
        env,
        { noStore: true }
      );
    }
    return jsonResponse(
      {
        configured: true,
        status: 'callback_pending',
        message: 'GitHub credentials detected. Complete OAuth callback handler registration before enabling redirects.',
      },
      501,
      request,
      env,
      { noStore: true }
    );
  }

  // Phase 4: GitHub import preview (URL parse only — never fabricates repo metadata)
  if (pathname === '/api/github/import-preview' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ repoUrl?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const repo = parseGithubRepoUrl(String(body.data?.repoUrl ?? ''));
    if (!repo) {
      return jsonResponse({ error: 'Enter a valid https://github.com/owner/repository URL.' }, 400, request, env);
    }
    return jsonResponse(
      {
        repo,
        liveFetchAvailable: false,
        suggestedName: repo.repo.replace(/[-_]+/g, ' '),
        message: 'URL parsed safely. Live GitHub metadata import requires configured GitHub OAuth credentials.',
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Phase 4: GitHub Webhook with HMAC-SHA256 signature verification & delivery dedupe
  if (pathname === '/api/webhooks/github' && method === 'POST') {
    if (!env.GITHUB_WEBHOOK_SECRET) {
      return jsonResponse(
        {
          error: 'GITHUB_WEBHOOK_SECRET is not configured on this Worker. Webhook ingestion is disabled.',
          status: 'unconfigured',
        },
        501,
        request,
        env,
        { noStore: true }
      );
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_JSON_BODY_BYTES) {
      return jsonResponse({ error: 'Webhook payload is too large.' }, 413, request, env, { noStore: true });
    }
    const sig = request.headers.get('x-hub-signature-256');
    const valid = await verifyGithubWebhookSignature(env.GITHUB_WEBHOOK_SECRET, rawBody, sig);
    if (!valid) {
      return jsonResponse({ error: 'Invalid webhook signature.' }, 401, request, env, { noStore: true });
    }
    const deliveryId = request.headers.get('x-github-delivery') ?? '';
    const eventType = request.headers.get('x-github-event') ?? 'unknown';
    if (deliveryId) {
      try {
        const existing = await env.DB.prepare(
          'SELECT id FROM github_webhook_deliveries WHERE delivery_id = ?'
        ).bind(deliveryId).first<{ id: string }>();
        if (existing) {
          return jsonResponse({ ok: true, deduplicated: true }, 200, request, env, { noStore: true });
        }
        await env.DB.prepare(
          `INSERT INTO github_webhook_deliveries (id, delivery_id, event_type, signature_valid, status, received_at)
           VALUES (?, ?, ?, 1, 'received', ?)`
        ).bind(crypto.randomUUID(), deliveryId, eventType, new Date().toISOString()).run();
      } catch (err) {
        if (isMissingTableError(err)) {
          return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
        }
        throw err;
      }
    }
    return jsonResponse({ ok: true, accepted: true, deliveryId: deliveryId || null }, 200, request, env, { noStore: true });
  }

  // (Phase 5 email verification & password reset routes live in workers/src/email.ts)

  // Phase 5: Moderation reports (strict moderator/admin check)
  if (pathname === '/api/admin/reports' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, { noStore: true });
    }
    const result = await env.DB.prepare(
      `SELECT r.id, r.reporter_id, u.username AS reporter_username, r.reported_type, r.reported_id, r.reason, r.status, r.created_at
       FROM reports r
       LEFT JOIN users u ON u.id = r.reporter_id
       ORDER BY r.created_at DESC
       LIMIT 100`
    ).all();
    return jsonResponse({ reports: result.results }, 200, request, env, { noStore: true });
  }

  const adminReportMatch = /^\/api\/admin\/reports\/([^/]+)$/.exec(pathname);
  if (adminReportMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ status?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const status = String(body.data?.status ?? '');
    if (!['open', 'reviewing', 'resolved', 'dismissed'].includes(status)) {
      return jsonResponse({ error: 'Invalid report status.' }, 400, request, env);
    }
    const result = await env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?').bind(status, adminReportMatch[1]).run();
    if (!Number(result.meta?.changes ?? 0)) {
      return jsonResponse({ error: 'Report not found.' }, 404, request, env, { noStore: true });
    }
    return jsonResponse({ ok: true, id: adminReportMatch[1], status }, 200, request, env, { noStore: true });
  }

  // Phase 5: Audit logs (moderator/admin only)
  if (pathname === '/api/admin/audit-logs' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, { noStore: true });
    }
    try {
      const result = await env.DB.prepare(
        `SELECT a.id, a.actor_user_id, u.username AS actor_username, a.project_id, a.action, a.target_type, a.target_id, a.created_at
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ORDER BY a.created_at DESC
         LIMIT 100`
      ).all();
      return jsonResponse({ logs: result.results }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) {
        return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
      }
      throw err;
    }
  }

  // Phase 4: GitHub webhook delivery history (moderator/admin only)
  if (pathname === '/api/admin/webhooks/history' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    try {
      const result = await env.DB.prepare(
        `SELECT id, delivery_id AS deliveryId, event_type AS eventType, signature_valid AS signatureValid, status, received_at AS receivedAt
         FROM github_webhook_deliveries
         ORDER BY received_at DESC
         LIMIT 100`
      ).all<{ id: string; deliveryId: string; eventType: string; signatureValid: number; status: string; receivedAt: string }>();
      const deliveries = (result.results ?? []).map((row) => ({
        id: row.id,
        deliveryId: row.deliveryId,
        eventType: row.eventType,
        signatureValid: Boolean(row.signatureValid),
        status: row.status,
        receivedAt: row.receivedAt,
      }));
      return jsonResponse({ deliveries }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) {
        return jsonResponse(
          { deliveries: [], migrationPending: '0007_phase4_5_6_platform.sql' },
          200,
          request,
          env,
          { noStore: true }
        );
      }
      throw err;
    }
  }

  // Phase 5: Safe user data export (never includes password_hash or token_hash)
  if (pathname === '/api/users/me/export' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const memberships = await env.DB.prepare(
      'SELECT project_id, role, membership_status, joined_at FROM project_members WHERE user_id = ?'
    ).bind(auth.user.id).all();
    const contributions = await env.DB.prepare(
      'SELECT id, project_id, contribution_type, description, verification_status, review_status, created_at FROM contributions WHERE user_id = ?'
    ).bind(auth.user.id).all();
    const bookmarks = await env.DB.prepare(
      'SELECT project_id, created_at FROM bookmarks WHERE user_id = ?'
    ).bind(auth.user.id).all();
    return jsonResponse(
      {
        exportedAt: new Date().toISOString(),
        account: toPublicUser(auth.user),
        memberships: memberships.results,
        contributions: contributions.results,
        bookmarks: bookmarks.results,
        note: 'Sensitive authentication credentials (password hashes and session tokens) are strictly excluded.',
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Phase 2: User search for project invitations
  if (pathname === '/api/users/search' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim();
    const like = `%${q}%`;
    const result = await env.DB.prepare(
      `SELECT id, username, display_name, avatar_url, availability
       FROM users
       WHERE deactivated_at IS NULL AND (? = '' OR username LIKE ? OR display_name LIKE ?)
       ORDER BY display_name ASC
       LIMIT 12`
    ).bind(q, like, like).all<Record<string, unknown>>();
    return jsonResponse(
      {
        users: result.results.map((r) => ({
          id: r.id,
          username: r.username,
          displayName: r.display_name,
          avatarUrl: r.avatar_url ?? null,
          availability: r.availability,
        })),
      },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // Phase 3: Mermaid validation (stateless pure check)
  const diagMatch = /^\/api\/projects\/([^/]+)\/diagrams\/validate$/.exec(pathname);
  if (diagMatch && method === 'POST') {
    const body = await readJsonBody<{ source?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    return jsonResponse(validateMermaidSyntax(String(body.data?.source ?? '')), 200, request, env);
  }

  // Phase 3: Attachment metadata validation (honest R2 unconfigured response)
  const attValidateMatch = /^\/api\/projects\/([^/]+)\/attachments\/validate$/.exec(pathname);
  if (attValidateMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ fileName?: string; mimeType?: string; sizeBytes?: number }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const check = validateAttachmentMeta({
      fileName: String(body.data?.fileName ?? ''),
      mimeType: String(body.data?.mimeType ?? ''),
      sizeBytes: Number(body.data?.sizeBytes ?? 0),
      projectSlug: attValidateMatch[1],
    });
    if (!check.ok) return jsonResponse({ error: check.error }, 400, request, env);
    return jsonResponse(
      {
        error: 'Validation passed, but binary uploads require a configured Cloudflare R2 bucket binding.',
        status: 'r2_unconfigured',
        preparedObjectKey: check.objectKey,
      },
      501,
      request,
      env,
      { noStore: true }
    );
  }

  // Phase 6: Notification preferences (returns defaults cleanly if migration 0007 pending)
  if (pathname === '/api/notifications/preferences' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const row = await env.DB.prepare(
        'SELECT * FROM notification_preferences WHERE user_id = ?'
      ).bind(auth.user.id).first<Record<string, unknown>>();
      if (!row) {
        return jsonResponse({ preferences: DEFAULT_NOTIFICATION_PREFERENCES }, 200, request, env, { noStore: true });
      }
      return jsonResponse(
        {
          preferences: normalizeNotificationPreferences({
            invitations: Boolean(row.invitations),
            taskAssignments: Boolean(row.task_assignments),
            discussionReplies: Boolean(row.discussion_replies),
            mentions: Boolean(row.mentions),
            contributionReviews: Boolean(row.contribution_reviews),
            teamUpdates: Boolean(row.team_updates),
            emailDigest: Boolean(row.email_digest),
            securityAlerts: true,
          }),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) {
        return jsonResponse(
          { preferences: DEFAULT_NOTIFICATION_PREFERENCES, migrationPending: '0007_phase4_5_6_platform.sql' },
          200,
          request,
          env,
          { noStore: true }
        );
      }
      throw err;
    }
  }

  if (pathname === '/api/notifications/preferences' && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<Record<string, unknown>>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const next = normalizeNotificationPreferences({
      invitations: typeof body.data?.invitations === 'boolean' ? body.data.invitations : true,
      taskAssignments: typeof body.data?.taskAssignments === 'boolean' ? body.data.taskAssignments : true,
      discussionReplies: typeof body.data?.discussionReplies === 'boolean' ? body.data.discussionReplies : true,
      mentions: typeof body.data?.mentions === 'boolean' ? body.data.mentions : true,
      contributionReviews: typeof body.data?.contributionReviews === 'boolean' ? body.data.contributionReviews : true,
      teamUpdates: typeof body.data?.teamUpdates === 'boolean' ? body.data.teamUpdates : true,
      emailDigest: typeof body.data?.emailDigest === 'boolean' ? body.data.emailDigest : false,
      securityAlerts: true,
    });
    try {
      await env.DB.prepare(
        `INSERT INTO notification_preferences
          (user_id, invitations, task_assignments, discussion_replies, mentions, contribution_reviews, team_updates, email_digest, security_alerts, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(user_id) DO UPDATE SET
          invitations = excluded.invitations,
          task_assignments = excluded.task_assignments,
          discussion_replies = excluded.discussion_replies,
          mentions = excluded.mentions,
          contribution_reviews = excluded.contribution_reviews,
          team_updates = excluded.team_updates,
          email_digest = excluded.email_digest,
          security_alerts = 1,
          updated_at = excluded.updated_at`
      ).bind(
        auth.user.id,
        next.invitations ? 1 : 0,
        next.taskAssignments ? 1 : 0,
        next.discussionReplies ? 1 : 0,
        next.mentions ? 1 : 0,
        next.contributionReviews ? 1 : 0,
        next.teamUpdates ? 1 : 0,
        next.emailDigest ? 1 : 0,
        new Date().toISOString()
      ).run();
      return jsonResponse({ preferences: next }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) {
        return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
      }
      throw err;
    }
  }

  // Remaining additive D1 routes return explicit 501 migration_pending on Workers until 0005–0007 are approved & applied
  const pendingMigrationPatterns: Array<{ re: RegExp; migration: string }> = [
    { re: /^\/api\/invitations(\/|$)/, migration: '0005_phase2_collaboration.sql' },
    { re: /^\/api\/projects\/[^/]+\/(invitations|onboarding)(\/|$)/, migration: '0005_phase2_collaboration.sql' },
    { re: /^\/api\/projects\/[^/]+\/tasks(\/[^/]+)?\/(dependencies|watch)/, migration: '0005_phase2_collaboration.sql' },
    { re: /^\/api\/projects\/[^/]+\/discussions(\/[^/]+)?\/react/, migration: '0005_phase2_collaboration.sql' },
    { re: /^\/api\/projects\/[^/]+\/(docs|adrs|rfcs|changelog|task-templates|attachments)(\/|$)/, migration: '0006_phase3_knowledge.sql' },
    { re: /^\/api\/projects\/[^/]+\/(github\/link|updates)(\/|$)/, migration: '0007_phase4_5_6_platform.sql' },
    { re: /^\/api\/users\/me\/coordination$/, migration: '0007_phase4_5_6_platform.sql' },
  ];
  for (const entry of pendingMigrationPatterns) {
    if (entry.re.test(pathname)) {
      return unappliedMigrationResponse(request, env, entry.migration);
    }
  }

  return null;
}
