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
import { getTaskBlockingState, wouldCreateTaskCycle } from '../../src/lib/phase2.ts';
import { DEFAULT_TASK_TEMPLATES, validateAttachmentMeta, validateMermaidSyntax } from '../../src/lib/phase3.ts';
import { buildPublicExportPlanSummary } from '../../src/lib/academyGeneratedPlan.ts';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
} from '../../src/lib/phase6.ts';
import { jsonResponse, readBoundedTextBody, readJsonBody } from './http.ts';
import { handleGithubWorkerRoute } from './github.ts';
import {
  githubRestRequest,
  isValidGithubEncryptionKey,
  loadAndDecryptUserGithubToken,
} from './githubClient.ts';
import { processGithubWebhookEvent } from './githubEcosystem.ts';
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
  // Phase 4: GitHub OAuth routes (delegated to dedicated workers/src/github.ts handler)
  if (
    pathname === '/api/github/status' ||
    pathname === '/api/github/oauth/start' ||
    pathname === '/api/github/oauth/launch' ||
    pathname === '/api/github/oauth/callback' ||
    pathname === '/api/github/connection'
  ) {
    const githubRes = await handleGithubWorkerRoute(request, env, pathname, method, requireAuth);
    if (githubRes) return githubRes;
  }

  // Phase 4: GitHub import preview (live metadata via connected token, safe URL-only fallback)
  if (pathname === '/api/github/import-preview' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ repoUrl?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const repo = parseGithubRepoUrl(String(body.data?.repoUrl ?? ''));
    if (!repo) {
      return jsonResponse({ error: 'Enter a valid https://github.com/owner/repository URL.' }, 400, request, env);
    }

    if (isValidGithubEncryptionKey(env.GITHUB_TOKEN_ENCRYPTION_KEY)) {
      try {
        const tokenRes = await loadAndDecryptUserGithubToken(
          env.DB,
          auth.user.id,
          env.GITHUB_TOKEN_ENCRYPTION_KEY!
        );
        if (tokenRes.ok) {
          const live = await githubRestRequest<{
            id: number;
            name: string;
            full_name: string;
            description: string | null;
            html_url: string;
            language: string | null;
            license?: { spdx_id?: string | null } | null;
            default_branch?: string;
            private?: boolean;
            visibility?: string;
            topics?: string[];
            stargazers_count?: number;
            forks_count?: number;
            open_issues_count?: number;
          }>(
            tokenRes.accessToken,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`
          );
          if (live.ok && live.data) {
            return jsonResponse(
              {
                repo,
                liveFetchAvailable: true,
                suggestedName: live.data.name || repo.repo.replace(/[-_]+/g, ' '),
                metadata: {
                  githubRepoId: String(live.data.id),
                  fullName: live.data.full_name,
                  description: live.data.description ?? '',
                  htmlUrl: live.data.html_url,
                  primaryLanguage: live.data.language ?? null,
                  license: live.data.license?.spdx_id ?? null,
                  defaultBranch: live.data.default_branch ?? 'main',
                  visibility: live.data.visibility ?? (live.data.private ? 'private' : 'public'),
                  topics: Array.isArray(live.data.topics) ? live.data.topics.slice(0, 12) : [],
                  stargazersCount: live.data.stargazers_count ?? 0,
                  forksCount: live.data.forks_count ?? 0,
                  openIssuesCount: live.data.open_issues_count ?? 0,
                },
                message: `Loaded live metadata from GitHub for ${live.data.full_name}.`,
              },
              200,
              request,
              env,
              { noStore: true }
            );
          }
        }
      } catch {
        // Fall through safely to URL-only parse if token cannot be decrypted or GitHub lookup fails
      }
    }

    return jsonResponse(
      {
        repo,
        liveFetchAvailable: false,
        suggestedName: repo.repo.replace(/[-_]+/g, ' '),
        message: 'URL parsed safely. Connect GitHub in Settings for live repository metadata preview.',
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
    const rawBodyResult = await readBoundedTextBody(request);
    if (!rawBodyResult.ok) {
      return jsonResponse(
        { error: rawBodyResult.error },
        rawBodyResult.status,
        request,
        env,
        { noStore: true },
      );
    }
    const rawBody = rawBodyResult.text;
    const sig = request.headers.get('x-hub-signature-256');
    const valid = await verifyGithubWebhookSignature(env.GITHUB_WEBHOOK_SECRET, rawBody, sig);
    if (!valid) {
      return jsonResponse({ error: 'Invalid webhook signature.' }, 401, request, env, { noStore: true });
    }
    const deliveryId = request.headers.get('x-github-delivery') ?? '';
    const eventType = request.headers.get('x-github-event') ?? 'unknown';
    if (deliveryId) {
      try {
        // Claim a delivery atomically. A separate SELECT followed by INSERT
        // races when GitHub retries the same webhook concurrently: both requests
        // can pass the SELECT and the loser would otherwise return a 500 on UNIQUE.
        const claim = await env.DB.prepare(
          `INSERT OR IGNORE INTO github_webhook_deliveries (id, delivery_id, event_type, signature_valid, status, received_at)
           VALUES (?, ?, ?, 1, 'received', ?)`
        ).bind(crypto.randomUUID(), deliveryId, eventType, new Date().toISOString()).run();
        if (Number(claim.meta?.changes ?? 0) !== 1) {
          return jsonResponse({ ok: true, deduplicated: true }, 200, request, env, { noStore: true });
        }
      } catch (err) {
        if (isMissingTableError(err)) {
          return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
        }
        throw err;
      }
    }
    let eventResult: { handled: boolean; linkedProjectId: string | null; itemsRecorded: number } = {
      handled: false,
      linkedProjectId: null,
      itemsRecorded: 0,
    };
    try {
      const parsedPayload = JSON.parse(rawBody) as unknown;
      if (parsedPayload && typeof parsedPayload === 'object' && !Array.isArray(parsedPayload)) {
        eventResult = await processGithubWebhookEvent(
          env.DB,
          eventType,
          parsedPayload as Record<string, unknown>
        );
      }
    } catch {
      // Malformed JSON or optional table absence must not fail HMAC-verified receipt acknowledgement
    }
    return jsonResponse(
      { ok: true, accepted: true, deliveryId: deliveryId || null, eventType, ...eventResult },
      200,
      request,
      env,
      { noStore: true }
    );
  }

  // (Phase 5 email verification & password reset routes live in workers/src/email.ts)

  // Phase 5: Moderation reports (strict moderator/admin check)
  if (pathname === '/api/admin/reports' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, { noStore: true });
    }
    const reqUrl = new URL(request.url);
    const statusFilter = (reqUrl.searchParams.get('status') ?? '').trim();
    const limit = Math.min(Math.max(Number.parseInt(reqUrl.searchParams.get('limit') ?? '100', 10) || 100, 1), 200);
    const offset = Math.max(Number.parseInt(reqUrl.searchParams.get('offset') ?? '0', 10) || 0, 0);
    const whereClause = ['open', 'reviewing', 'resolved', 'dismissed'].includes(statusFilter) ? 'WHERE r.status = ?' : '';
    const filterParams = whereClause ? [statusFilter] : [];
    const [result, countRow] = await Promise.all([
      env.DB.prepare(
        `SELECT r.id, r.reporter_id, u.username AS reporter_username, r.reported_type, r.reported_id, r.reason, r.status, r.created_at
         FROM reports r
         LEFT JOIN users u ON u.id = r.reporter_id
         ${whereClause}
         ORDER BY r.created_at DESC
         LIMIT ? OFFSET ?`
      ).bind(...filterParams, limit, offset).all(),
      env.DB.prepare(`SELECT COUNT(*) AS cnt FROM reports r ${whereClause}`)
        .bind(...filterParams)
        .first<{ cnt: number }>(),
    ]);
    return jsonResponse({ reports: result.results, total: Number(countRow?.cnt ?? 0), limit, offset }, 200, request, env, { noStore: true });
  }

  const adminReportMatch = /^\/api\/admin\/reports\/([^/]+)$/.exec(pathname);
  if (adminReportMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, { noStore: true });
    }
    let reportId: string;
    try {
      reportId = decodeURIComponent(adminReportMatch[1]);
    } catch {
      return jsonResponse({ error: 'Invalid report identifier.' }, 400, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ status?: string; note?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const status = String(body.data?.status ?? '');
    if (!['open', 'reviewing', 'resolved', 'dismissed'].includes(status)) {
      return jsonResponse({ error: 'Invalid report status.' }, 400, request, env, { noStore: true });
    }
    const note = typeof body.data?.note === 'string' ? body.data.note.trim().slice(0, 300) : '';
    const existing = await env.DB.prepare('SELECT id, status FROM reports WHERE id = ?')
      .bind(reportId)
      .first<{ id: string; status: string }>();
    if (!existing) {
      return jsonResponse({ error: 'Report not found.' }, 404, request, env, { noStore: true });
    }
    await env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?').bind(status, reportId).run();
    try {
      await env.DB.prepare(
        `INSERT INTO audit_logs (id, actor_user_id, project_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, NULL, ?, 'report', ?, ?, ?)`
      )
        .bind(
          `aud-${crypto.randomUUID()}`,
          auth.user.id,
          `admin.report_${status}`,
          reportId,
          JSON.stringify({ previousStatus: existing.status, nextStatus: status, ...(note ? { note } : {}) }),
          new Date().toISOString()
        )
        .run();
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
    }
    return jsonResponse({ ok: true, id: reportId, status }, 200, request, env, { noStore: true });
  }

  // Phase 5: Audit logs (moderator/admin only, filterable & paginated)
  if (pathname === '/api/admin/audit-logs' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'moderator' && auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, { noStore: true });
    }
    const reqUrl = new URL(request.url);
    const actionFilter = (reqUrl.searchParams.get('action') ?? '').trim().toLowerCase();
    const q = (reqUrl.searchParams.get('q') ?? '').trim().toLowerCase();
    const limit = Math.min(Math.max(Number.parseInt(reqUrl.searchParams.get('limit') ?? '100', 10) || 100, 1), 200);
    const offset = Math.max(Number.parseInt(reqUrl.searchParams.get('offset') ?? '0', 10) || 0, 0);
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (actionFilter) {
      conditions.push('LOWER(a.action) LIKE ?');
      params.push(`%${actionFilter}%`);
    }
    if (q) {
      const pattern = `%${q}%`;
      conditions.push('(LOWER(a.action) LIKE ? OR LOWER(a.target_type) LIKE ? OR LOWER(a.target_id) LIKE ? OR LOWER(COALESCE(u.username, \'\')) LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    try {
      const [result, countRow] = await Promise.all([
        env.DB.prepare(
          `SELECT a.id, a.actor_user_id, u.username AS actor_username, a.project_id, a.action,
                  a.target_type, a.target_id, a.metadata_json, a.created_at
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_user_id
           ${whereClause}
           ORDER BY a.created_at DESC
           LIMIT ? OFFSET ?`
        ).bind(...params, limit, offset).all(),
        env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ${whereClause}`
        ).bind(...params).first<{ cnt: number }>(),
      ]);
      return jsonResponse(
        { logs: result.results, total: Number(countRow?.cnt ?? 0), limit, offset },
        200,
        request,
        env,
        { noStore: true }
      );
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
    const [memberships, contributions, bookmarks] = await env.DB.batch([
      env.DB.prepare(
        'SELECT project_id, role, membership_status, joined_at FROM project_members WHERE user_id = ?',
      ).bind(auth.user.id),
      env.DB.prepare(
        'SELECT id, project_id, contribution_type, description, verification_status, review_status, created_at FROM contributions WHERE user_id = ?',
      ).bind(auth.user.id),
      env.DB.prepare(
        'SELECT project_id, created_at FROM bookmarks WHERE user_id = ?',
      ).bind(auth.user.id),
    ]);

    // Account-level community activity, notifications and safe API-key metadata.
    // Raw API-key hashes are never exported; keys can only be revealed at creation.
    const [communityPosts, notifications, apiKeyMetadata] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM community_posts WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT id, user_id, label, key_prefix, scopes_json, last_used_at, expires_at, revoked_at, created_at FROM api_keys WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
    ]);

    // Early platform preferences, mentorship, learning, organization,
    // opportunity and linked GitHub account data.
    const [
      notificationPreferencesRows,
      coordinationPreferencesRows,
      asyncTeamUpdates,
      authoredAuditEvents,
      oauthIdentities,
      githubIdentities,
      linkedGithubRepositories,
      mentorshipProfileRows,
      mentorshipRequests,
      mentorshipGoals,
      mentorshipSessions,
      learningPlans,
      submittedLearningResources,
      organizationMemberships,
      authoredOrganizationAnnouncements,
      organizationProjectAssignments,
      opportunityApplications,
      talentDiscoveryPreferencesRows,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM user_coordination_preferences WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM async_team_updates WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM audit_logs WHERE actor_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT id, user_id, provider, provider_user_id, provider_username, avatar_url, linked_at, updated_at FROM oauth_identities WHERE user_id = ? ORDER BY linked_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM github_identities WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT id, project_id, owner, repo_name, repo_url, default_branch, visibility, sync_status, last_synced_at, linked_by_user_id, created_at, updated_at FROM github_repositories WHERE linked_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM mentorship_profiles WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM mentorship_requests WHERE mentor_id = ? OR learner_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT g.* FROM mentorship_goals g JOIN mentorship_requests r ON r.id = g.mentorship_id WHERE r.mentor_id = ? OR r.learner_id = ? ORDER BY g.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT s.* FROM mentorship_sessions s JOIN mentorship_requests r ON r.id = s.mentorship_id WHERE r.mentor_id = ? OR r.learner_id = ? OR s.recorded_by_user_id = ? ORDER BY s.created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM learning_plans WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM learning_resources WHERE submitted_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM organization_members WHERE user_id = ? ORDER BY joined_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM organization_announcements WHERE author_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM organization_projects WHERE assigned_by_user_id = ? ORDER BY assigned_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM opportunity_applications WHERE applicant_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM talent_discovery_opt_in WHERE user_id = ?').bind(auth.user.id),
    ]);
    const notificationPreferences = notificationPreferencesRows.results[0] ?? null;
    const coordinationPreferences = coordinationPreferencesRows.results[0] ?? null;
    const mentorshipProfile = mentorshipProfileRows.results[0] ?? null;
    const talentDiscoveryPreferences = talentDiscoveryPreferencesRows.results[0] ?? null;

    // Community revisions, bookmarks, subscriptions, accepted answers and tags.
    const [
      communityPostRevisions,
      communityBookmarks,
      communityTopicSubscriptions,
      acceptedCommunityAnswers,
      communityPostTags,
      nysorQuestClaims,
      nysorDiscussionReplies,
      nysorLobbyAuditEvents,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT r.* FROM community_post_revisions r WHERE r.editor_id = ? OR r.post_id IN (SELECT id FROM community_posts WHERE user_id = ?) ORDER BY r.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM community_bookmarks WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM community_topic_subscriptions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT a.* FROM community_accepted_answers a WHERE a.accepted_by_user_id = ? OR a.post_id IN (SELECT id FROM community_posts WHERE user_id = ?) ORDER BY a.accepted_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM community_post_tags WHERE post_id IN (SELECT id FROM community_posts WHERE user_id = ?) ORDER BY tag ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM nysor_quest_claims WHERE user_id = ? ORDER BY claimed_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM nysor_discussion_replies WHERE author_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT id, actor_user_id, actor_label, action, target_type, target_id, detail, created_at FROM nysor_lobby_audit_events WHERE actor_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
    ]);

    // Core project collaboration and knowledge authored, assigned or accessed
    // by this account. Invitation hashes and storage object keys are excluded.
    const [
      projectRecords,
      authoredOrAssignedTasks,
      memberProjectMilestones,
      projectInvitations,
      authoredTaskDependencies,
      watchedTasks,
      taskAssignmentHistory,
      authoredDiscussions,
      discussionComments,
      discussionReactions,
      onboardingProgress,
      contributionReviewHistory,
      projectDocuments,
      projectAdrs,
      projectRfcs,
      projectChangelog,
      authoredTaskTemplates,
      uploadedAttachments,
      submittedReports,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT DISTINCT p.* FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ? WHERE p.owner_id = ? OR pm.user_id = ? ORDER BY p.created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM project_tasks WHERE creator_id = ? OR assigned_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT m.* FROM project_milestones m WHERE m.project_id IN (SELECT project_id FROM project_members WHERE user_id = ? UNION SELECT id FROM projects WHERE owner_id = ?)').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT id, project_id, inviter_id, invitee_user_id, role, message, status, expires_at, responded_at, created_at FROM project_invitations WHERE inviter_id = ? OR invitee_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM task_dependencies WHERE created_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM task_watchers WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM task_assignment_history WHERE changed_by_user_id = ? OR previous_assignee_id = ? OR new_assignee_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM project_discussions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT c.* FROM discussion_comments c WHERE c.user_id = ? OR c.discussion_id IN (SELECT id FROM project_discussions WHERE user_id = ?) ORDER BY c.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM discussion_reactions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM onboarding_progress WHERE user_id = ? ORDER BY completed_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT h.* FROM contribution_review_history h WHERE h.reviewer_id = ? OR h.contribution_id IN (SELECT id FROM contributions WHERE user_id = ?) ORDER BY h.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM project_documents WHERE author_id = ? OR updated_by_user_id = ? OR project_id IN (SELECT project_id FROM project_members WHERE user_id = ? UNION SELECT id FROM projects WHERE owner_id = ?) ORDER BY updated_at ASC').bind(auth.user.id, auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM project_adrs WHERE author_id = ? OR project_id IN (SELECT project_id FROM project_members WHERE user_id = ? UNION SELECT id FROM projects WHERE owner_id = ?) ORDER BY updated_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM project_rfcs WHERE author_id = ? OR project_id IN (SELECT project_id FROM project_members WHERE user_id = ? UNION SELECT id FROM projects WHERE owner_id = ?) ORDER BY updated_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM project_changelog WHERE author_id = ? OR project_id IN (SELECT project_id FROM project_members WHERE user_id = ? UNION SELECT id FROM projects WHERE owner_id = ?) ORDER BY published_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM task_templates WHERE created_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT id, project_id, uploader_id, original_name, mime_type, size_bytes, visibility, storage_backend, created_at FROM project_attachments WHERE uploader_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM reports WHERE reporter_id = ? ORDER BY created_at ASC').bind(auth.user.id),
    ]);

    // Export post-Phase-26 user-owned data too. The AI-authored plan JSON is
    // intentionally included for its owner (including private answer keys),
    // but is never returned by the public Academy plan endpoint.
    const [
      academyProfileRows,
      academyProgress,
      academyMastery,
      academySubmissions,
      academyMentorMessages,
      academyForumPosts,
      academyForumReplies,
      academyForumReports,
      academyGeneratedPlans,
      aiUsageLogs,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM academy_learner_profiles WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_lesson_progress WHERE user_id = ? ORDER BY updated_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_concept_mastery WHERE user_id = ? ORDER BY concept ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_submissions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_mentor_messages WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_forum_posts WHERE author_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_forum_replies WHERE author_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_forum_reports WHERE reporter_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM academy_generated_plans WHERE user_id = ? ORDER BY version ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM ai_usage_logs WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
    ]);
    const academyProfile = academyProfileRows.results[0] ?? null;

    // Professional identity, freelance activity and marketplace participation.
    // Credential references and payment-provider reference strings are excluded.
    const [
      portfolioProfileRows,
      portfolioCaseStudies,
      portfolioExperience,
      portfolioEducation,
      portfolioAwards,
      portfolioRecommendations,
      externalProviderConnections,
      externalAchievements,
      recruiterAccessRows,
      sellerProfileRows,
      serviceListings,
      serviceOrders,
      serviceOrderMessages,
      serviceDeliveries,
      serviceReviews,
      savedServices,
      eligibilityDeclarationRows,
      projectContracts,
      contractApplications,
      contractMilestones,
      marketplaceDisputes,
      hiringRecruiterMemberships,
      hiringShortlists,
      hiringPipelineNotes,
      recruiterBlocks,
      servicePackages,
      serviceFaqs,
      serviceCustomOffers,
      marketplacePaymentRecords,
      marketplaceInvoices,
      attributionDisputes,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM portfolio_profiles WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM portfolio_case_studies WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM portfolio_experience WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM portfolio_education WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM portfolio_awards WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM portfolio_recommendations WHERE recipient_user_id = ? OR author_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT id, user_id, provider_id, external_handle, profile_url, integration_mode, connection_status, granted_scopes_json, last_synced_at, created_at, updated_at FROM external_provider_connections WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM external_achievements WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM recruiter_access_controls WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM freelance_seller_profiles WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM service_listings WHERE seller_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM service_orders WHERE buyer_user_id = ? OR seller_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM service_order_messages WHERE sender_user_id = ? OR order_id IN (SELECT id FROM service_orders WHERE buyer_user_id = ? OR seller_user_id = ?) ORDER BY created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM service_deliveries WHERE seller_user_id = ? OR order_id IN (SELECT id FROM service_orders WHERE buyer_user_id = ? OR seller_user_id = ?) ORDER BY created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM service_reviews WHERE reviewer_user_id = ? OR subject_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM service_saved WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM user_eligibility_declarations WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM project_contracts WHERE client_user_id = ? OR awarded_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT a.* FROM contract_applications a JOIN project_contracts c ON c.id = a.contract_id WHERE a.applicant_user_id = ? OR c.client_user_id = ? OR c.awarded_user_id = ? ORDER BY a.created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT m.* FROM contract_milestones m JOIN project_contracts c ON c.id = m.contract_id WHERE c.client_user_id = ? OR c.awarded_user_id = ? ORDER BY m.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT d.* FROM marketplace_disputes d LEFT JOIN service_orders o ON o.id = d.order_id WHERE d.reporter_user_id = ? OR o.buyer_user_id = ? OR o.seller_user_id = ? ORDER BY d.created_at ASC').bind(auth.user.id, auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM hiring_recruiters WHERE user_id = ? ORDER BY added_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM hiring_shortlists WHERE candidate_user_id = ? OR added_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM hiring_pipeline_notes WHERE author_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM recruiter_blocks WHERE developer_user_id = ? OR blocked_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT p.* FROM service_packages p JOIN service_listings s ON s.id = p.service_id WHERE s.seller_user_id = ? ORDER BY p.service_id, p.tier').bind(auth.user.id),
      env.DB.prepare('SELECT f.* FROM service_faqs f JOIN service_listings s ON s.id = f.service_id WHERE s.seller_user_id = ? ORDER BY f.service_id, f.sort_order').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM service_custom_offers WHERE seller_user_id = ? OR buyer_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT p.id, p.order_id, p.provider_name, p.currency, p.subtotal_cents, p.platform_fee_cents, p.total_cents, p.seller_net_cents, p.payment_status, p.payout_status, p.is_test_transaction, p.created_at, p.updated_at FROM marketplace_payment_records p JOIN service_orders o ON o.id = p.order_id WHERE o.buyer_user_id = ? OR o.seller_user_id = ? ORDER BY p.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT i.* FROM marketplace_invoices i JOIN service_orders o ON o.id = i.order_id WHERE o.buyer_user_id = ? OR o.seller_user_id = ? ORDER BY i.issued_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM attribution_disputes WHERE requester_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
    ]);
    const portfolioProfile = portfolioProfileRows.results[0] ?? null;
    const recruiterAccess = recruiterAccessRows.results[0] ?? null;
    const sellerProfile = sellerProfileRows.results[0] ?? null;
    const eligibilityDeclaration = eligibilityDeclarationRows.results[0] ?? null;

    // Network and direct collaboration data. Include messages only in DMs
    // where the exporting user is a participant; channel messages are limited
    // to content authored by that user.
    const [
      networkProfileRows,
      networkHiddenRecommendations,
      networkMatchFeedback,
      networkConnections,
      networkFollows,
      networkBlocks,
      dmConversations,
      dmMessages,
      dmReactions,
      ownedSpaces,
      spaceMemberships,
      authoredChannelMessages,
      hostedEvents,
      eventRegistrations,
      networkReports,
      dmParticipantSettings,
      createdSpaceInvites,
      channelReactions,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM network_profiles WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_hidden_recommendations WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_match_feedback WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_connections WHERE requester_id = ? OR recipient_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM network_follows WHERE follower_id = ? OR target_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM network_blocks WHERE blocker_id = ? OR blocked_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT c.* FROM dm_conversations c JOIN dm_participants p ON p.conversation_id = c.id WHERE p.user_id = ? ORDER BY c.updated_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT m.* FROM dm_messages m WHERE m.conversation_id IN (SELECT conversation_id FROM dm_participants WHERE user_id = ?) ORDER BY m.created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM dm_reactions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_spaces WHERE owner_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_space_members WHERE user_id = ? ORDER BY joined_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_channel_messages WHERE sender_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_events WHERE host_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_event_registrations WHERE user_id = ? ORDER BY registered_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_reports WHERE reporter_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM dm_participants WHERE user_id = ? ORDER BY joined_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT id, space_id, created_by, max_uses, uses_count, expires_at, created_at FROM network_space_invites WHERE created_by = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM network_channel_reactions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
    ]);
    const networkProfile = networkProfileRows.results[0] ?? null;

    // Extensions, cloud workspace configuration, gaming, Nysor, guild and
    // ecosystem contributions. Omit external workspace identifiers and
    // append-only legacy reward tables that were retired in migration 0023.
    const [
      createdExtensions,
      extensionInstallations,
      publishedExtensionVersions,
      extensionReviews,
      cloudWorkspaceSettings,
      createdGamingMissions,
      gamingSubmissions,
      gamingTeams,
      gamingTeamMemberships,
      nysorRankRows,
      createdNysorQuests,
      nysorQuestSubmissions,
      nysorDiscussionPosts,
      ownedGuilds,
      guildMemberships,
      guildInvitations,
      squadMemberships,
      createdChallenges,
      challengeStars,
      challengeSubmissions,
      challengeReviews,
      reputationLedger,
      ecosystemAchievements,
      collaborationRoles,
      collaborationApplications,
      ecosystemReports,
      createdSquads,
      guildMembershipEvents,
      guildChallengeEntries,
      challengeAwards,
      challengeReviewHistory,
    ] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM extensions WHERE creator_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM extension_installations WHERE user_id = ? ORDER BY installed_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM extension_versions WHERE published_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM extension_qualification_reviews WHERE reviewer_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT id, user_id, project_id, provider_id, state, max_session_minutes, idle_shutdown_minutes, storage_quota_gb, hard_credit_cap, unlimited_plan, created_at, updated_at FROM cloud_workspace_records WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM gaming_missions WHERE created_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM gaming_submissions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM gaming_mission_teams WHERE created_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM gaming_mission_team_members WHERE user_id = ? ORDER BY joined_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM nysor_contributor_ranks WHERE user_id = ?').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM nysor_quests WHERE created_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM nysor_quest_submissions WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM nysor_discussion_posts WHERE author_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM guilds WHERE owner_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM guild_members WHERE user_id = ? ORDER BY joined_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM guild_invitations WHERE invited_user_id = ? OR invited_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM squad_members WHERE user_id = ? ORDER BY joined_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM challenges WHERE creator_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM challenge_stars WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM challenge_submissions WHERE submitter_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM challenge_reviews WHERE reviewer_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM reputation_ledger WHERE user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM ecosystem_user_achievements WHERE user_id = ? ORDER BY awarded_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM collaboration_roles WHERE created_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM collaboration_applications WHERE applicant_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM ecosystem_reports WHERE reporter_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM squads WHERE leader_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT * FROM guild_membership_events WHERE user_id = ? OR actor_user_id = ? ORDER BY created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT * FROM guild_challenge_entries WHERE registered_by_user_id = ? ORDER BY created_at ASC').bind(auth.user.id),
      env.DB.prepare('SELECT a.* FROM challenge_awards a LEFT JOIN challenge_submissions s ON s.id = a.submission_id WHERE a.awarded_by_user_id = ? OR s.submitter_user_id = ? ORDER BY a.created_at ASC').bind(auth.user.id, auth.user.id),
      env.DB.prepare('SELECT r.* FROM challenge_reviews r LEFT JOIN challenge_submissions s ON s.id = r.submission_id WHERE r.reviewer_user_id = ? OR s.submitter_user_id = ? ORDER BY r.created_at ASC').bind(auth.user.id, auth.user.id),
    ]);
    const nysorRank = nysorRankRows.results[0] ?? null;
    return jsonResponse(
      {
        exportedAt: new Date().toISOString(),
        account: toPublicUser(auth.user),
        memberships: memberships.results,
        contributions: contributions.results,
        bookmarks: bookmarks.results,
        academy: {
          profile: academyProfile,
          lessonProgress: academyProgress.results,
          conceptMastery: academyMastery.results,
          submissions: academySubmissions.results,
          mentorMessages: academyMentorMessages.results,
          forumPosts: academyForumPosts.results,
          forumReplies: academyForumReplies.results,
          forumReports: academyForumReports.results,
          generatedPlans: (academyGeneratedPlans.results as Array<{
            id: string; version: number; status: string; title: string; summary: string;
            target_outcome: string; estimated_weeks: number; provider: string;
            model?: string | null; created_at: string; updated_at: string; plan_json?: string;
          }>).map(buildPublicExportPlanSummary),
        },
        aiUsageLogs: aiUsageLogs.results,
        accountActivity: {
          communityPosts: communityPosts.results,
          notifications: notifications.results,
          apiKeys: apiKeyMetadata.results,
          notificationPreferences,
          coordinationPreferences,
          auditEvents: authoredAuditEvents.results,
          githubOAuthIdentity: oauthIdentities.results,
          githubAccount: githubIdentities.results[0] ?? null,
          linkedGithubRepositories: linkedGithubRepositories.results,
          asyncTeamUpdates: asyncTeamUpdates.results,
        },
        mentorship: {
          profile: mentorshipProfile,
          requests: mentorshipRequests.results,
          goals: mentorshipGoals.results,
          sessions: mentorshipSessions.results,
          learningPlans: learningPlans.results,
          submittedResources: submittedLearningResources.results,
        },
        organizationsAndOpportunities: {
          memberships: organizationMemberships.results,
          authoredAnnouncements: authoredOrganizationAnnouncements.results,
          projectAssignments: organizationProjectAssignments.results,
          applications: opportunityApplications.results,
          talentDiscoveryPreferences,
        },
        community: {
          postRevisions: communityPostRevisions.results,
          bookmarks: communityBookmarks.results,
          topicSubscriptions: communityTopicSubscriptions.results,
          acceptedAnswers: acceptedCommunityAnswers.results,
          postTags: communityPostTags.results,
        },
        nysorActivity: {
          questClaims: nysorQuestClaims.results,
          discussionReplies: nysorDiscussionReplies.results,
          auditEvents: nysorLobbyAuditEvents.results,
        },
        projectActivity: {
          projects: projectRecords.results,
          tasks: authoredOrAssignedTasks.results,
          milestones: memberProjectMilestones.results,
          invitations: projectInvitations.results,
          taskDependencies: authoredTaskDependencies.results,
          taskWatches: watchedTasks.results,
          assignmentHistory: taskAssignmentHistory.results,
          discussions: authoredDiscussions.results,
          discussionComments: discussionComments.results,
          discussionReactions: discussionReactions.results,
          onboardingProgress: onboardingProgress.results,
          contributionReviewHistory: contributionReviewHistory.results,
          documents: projectDocuments.results,
          architectureDecisionRecords: projectAdrs.results,
          rfcProposals: projectRfcs.results,
          changelogEntries: projectChangelog.results,
          taskTemplates: authoredTaskTemplates.results,
          uploadedAttachments: uploadedAttachments.results,
          reports: submittedReports.results,
        },
        professional: {
          portfolioProfile,
          caseStudies: portfolioCaseStudies.results,
          experience: portfolioExperience.results,
          education: portfolioEducation.results,
          awards: portfolioAwards.results,
          recommendations: portfolioRecommendations.results,
          externalProviderConnections: externalProviderConnections.results,
          externalAchievements: externalAchievements.results,
          recruiterAccess,
          sellerProfile,
          serviceListings: serviceListings.results,
          serviceOrders: serviceOrders.results,
          serviceOrderMessages: serviceOrderMessages.results,
          serviceDeliveries: serviceDeliveries.results,
          serviceReviews: serviceReviews.results,
          savedServices: savedServices.results,
          eligibilityDeclaration,
          contracts: projectContracts.results,
          contractApplications: contractApplications.results,
          contractMilestones: contractMilestones.results,
          marketplaceDisputes: marketplaceDisputes.results,
          recruiterMemberships: hiringRecruiterMemberships.results,
          hiringShortlists: hiringShortlists.results,
          authoredHiringNotes: hiringPipelineNotes.results,
          recruiterBlocks: recruiterBlocks.results,
          servicePackages: servicePackages.results,
          serviceFaqs: serviceFaqs.results,
          customOffers: serviceCustomOffers.results,
          paymentSummaries: marketplacePaymentRecords.results,
          invoices: marketplaceInvoices.results,
          attributionDisputes: attributionDisputes.results,
        },
        network: {
          profile: networkProfile,
          hiddenRecommendations: networkHiddenRecommendations.results,
          matchFeedback: networkMatchFeedback.results,
          connections: networkConnections.results,
          follows: networkFollows.results,
          blocks: networkBlocks.results,
          conversations: dmConversations.results,
          conversationMessages: dmMessages.results,
          reactions: dmReactions.results,
          ownedSpaces: ownedSpaces.results,
          memberships: spaceMemberships.results,
          authoredChannelMessages: authoredChannelMessages.results,
          hostedEvents: hostedEvents.results,
          eventRegistrations: eventRegistrations.results,
          reports: networkReports.results,
          dmParticipantSettings: dmParticipantSettings.results,
          createdInvites: createdSpaceInvites.results,
          channelReactions: channelReactions.results,
        },
        ecosystem: {
          createdExtensions: createdExtensions.results,
          extensionInstallations: extensionInstallations.results,
          publishedExtensionVersions: publishedExtensionVersions.results,
          extensionReviews: extensionReviews.results,
          cloudWorkspaceSettings: cloudWorkspaceSettings.results,
          createdGamingMissions: createdGamingMissions.results,
          gamingSubmissions: gamingSubmissions.results,
          gamingTeams: gamingTeams.results,
          gamingTeamMemberships: gamingTeamMemberships.results,
          nysorRank,
          createdNysorQuests: createdNysorQuests.results,
          nysorQuestSubmissions: nysorQuestSubmissions.results,
          nysorDiscussionPosts: nysorDiscussionPosts.results,
          ownedGuilds: ownedGuilds.results,
          guildMemberships: guildMemberships.results,
          guildInvitations: guildInvitations.results,
          squadMemberships: squadMemberships.results,
          createdChallenges: createdChallenges.results,
          challengeStars: challengeStars.results,
          challengeSubmissions: challengeSubmissions.results,
          challengeReviews: challengeReviews.results,
          reputationLedger: reputationLedger.results,
          achievements: ecosystemAchievements.results,
          collaborationRoles: collaborationRoles.results,
          collaborationApplications: collaborationApplications.results,
          reports: ecosystemReports.results,
          createdSquads: createdSquads.results,
          guildMembershipEvents: guildMembershipEvents.results,
          guildChallengeEntries: guildChallengeEntries.results,
          challengeAwards: challengeAwards.results,
          challengeReviewHistory: challengeReviewHistory.results,
        },
        note: 'Sensitive authentication credentials, provider tokens/references, API-key hashes and payment-provider references are excluded. AI-generated plan contents and private assessment keys are included only in this authenticated export for the plan owner. Shared direct-message history is included only for conversations where this account is a participant.',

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
    const project = await env.DB.prepare(
      'SELECT id, owner_id FROM projects WHERE slug = ?',
    ).bind(decodeURIComponent(attValidateMatch[1])).first<{ id: string; owner_id: string }>();
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    const membership = project.owner_id === auth.user.id
      ? { role: 'owner' }
      : await env.DB.prepare(
          "SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active'",
        ).bind(project.id, auth.user.id).first<{ role: string }>();
    const role = membership?.role ?? null;
    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (!role && !isPlatformManager) {
      return jsonResponse({ error: 'Join this project before validating an attachment upload.' }, 403, request, env, { noStore: true });
    }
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

  // Phase 6 (0007): Collaboration, timezone & privacy preferences
  if (pathname === '/api/users/me/coordination' && (method === 'GET' || method === 'PATCH')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      if (method === 'GET') {
        const row = await env.DB.prepare(
          `SELECT timezone, preferred_hours, remote_collaboration, open_to_mentorship,
                  profile_visibility, show_contribution_breakdown, show_contact_links, updated_at
           FROM user_coordination_preferences
           WHERE user_id = ?`
        )
          .bind(auth.user.id)
          .first<{
            timezone: string;
            preferred_hours: string;
            remote_collaboration: number;
            open_to_mentorship: number;
            profile_visibility: string;
            show_contribution_breakdown: number;
            show_contact_links: number;
            updated_at: string;
          }>();
        if (!row) {
          return jsonResponse(
            {
              preferences: {
                timezone: 'UTC',
                preferredHours: '',
                remoteCollaboration: true,
                openToMentorship: false,
                profileVisibility: 'public',
                showContributionBreakdown: true,
                showContactLinks: true,
                updatedAt: null,
              },
            },
            200,
            request,
            env,
            { noStore: true }
          );
        }
        return jsonResponse(
          {
            preferences: {
              timezone: row.timezone,
              preferredHours: row.preferred_hours,
              remoteCollaboration: Boolean(row.remote_collaboration),
              openToMentorship: Boolean(row.open_to_mentorship),
              profileVisibility: row.profile_visibility === 'members_only' ? 'members_only' : 'public',
              showContributionBreakdown: Boolean(row.show_contribution_breakdown),
              showContactLinks: Boolean(row.show_contact_links),
              updatedAt: row.updated_at,
            },
          },
          200,
          request,
          env,
          { noStore: true }
        );
      }

      const body = await readJsonBody<Record<string, unknown>>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const data = body.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return jsonResponse({ error: 'Invalid coordination preferences payload.' }, 400, request, env, { noStore: true });
      }

      const existing = await env.DB.prepare(
        `SELECT timezone, preferred_hours, remote_collaboration, open_to_mentorship,
                profile_visibility, show_contribution_breakdown, show_contact_links
         FROM user_coordination_preferences
         WHERE user_id = ?`
      )
        .bind(auth.user.id)
        .first<{
          timezone: string;
          preferred_hours: string;
          remote_collaboration: number;
          open_to_mentorship: number;
          profile_visibility: string;
          show_contribution_breakdown: number;
          show_contact_links: number;
        }>();

      let timezone = existing?.timezone ?? 'UTC';
      if ('timezone' in data && data.timezone !== undefined) {
        if (typeof data.timezone !== 'string') {
          return jsonResponse({ error: 'timezone must be a string.' }, 400, request, env, { noStore: true });
        }
        const trimmed = data.timezone.trim();
        if (!trimmed || trimmed.length > 64) {
          return jsonResponse({ error: 'timezone must be between 1 and 64 characters.' }, 400, request, env, { noStore: true });
        }
        timezone = trimmed;
      }

      let preferredHours = existing?.preferred_hours ?? '';
      if ('preferredHours' in data && data.preferredHours !== undefined) {
        if (typeof data.preferredHours !== 'string') {
          return jsonResponse({ error: 'preferredHours must be a string.' }, 400, request, env, { noStore: true });
        }
        const trimmed = data.preferredHours.trim();
        if (trimmed.length > 80) {
          return jsonResponse({ error: 'preferredHours must be 80 characters or fewer.' }, 400, request, env, { noStore: true });
        }
        preferredHours = trimmed;
      }

      const readBoolField = (field: string, fallback: boolean): { ok: true; value: boolean } | { ok: false; error: string } => {
        if (!(field in data) || data[field] === undefined) return { ok: true, value: fallback };
        if (typeof data[field] !== 'boolean') return { ok: false, error: `${field} must be a boolean.` };
        return { ok: true, value: data[field] as boolean };
      };

      const remoteRes = readBoolField('remoteCollaboration', existing ? Boolean(existing.remote_collaboration) : true);
      if (!remoteRes.ok) return jsonResponse({ error: remoteRes.error }, 400, request, env, { noStore: true });
      const mentorRes = readBoolField('openToMentorship', existing ? Boolean(existing.open_to_mentorship) : false);
      if (!mentorRes.ok) return jsonResponse({ error: mentorRes.error }, 400, request, env, { noStore: true });
      const contribRes = readBoolField('showContributionBreakdown', existing ? Boolean(existing.show_contribution_breakdown) : true);
      if (!contribRes.ok) return jsonResponse({ error: contribRes.error }, 400, request, env, { noStore: true });
      const linksRes = readBoolField('showContactLinks', existing ? Boolean(existing.show_contact_links) : true);
      if (!linksRes.ok) return jsonResponse({ error: linksRes.error }, 400, request, env, { noStore: true });

      let profileVisibility: 'public' | 'members_only' =
        existing?.profile_visibility === 'members_only' ? 'members_only' : 'public';
      if ('profileVisibility' in data && data.profileVisibility !== undefined) {
        if (data.profileVisibility !== 'public' && data.profileVisibility !== 'members_only') {
          return jsonResponse(
            { error: "profileVisibility must be 'public' or 'members_only'." },
            400,
            request,
            env,
            { noStore: true }
          );
        }
        profileVisibility = data.profileVisibility;
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_coordination_preferences (
           user_id, timezone, preferred_hours, remote_collaboration, open_to_mentorship,
           profile_visibility, show_contribution_breakdown, show_contact_links, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           timezone = excluded.timezone,
           preferred_hours = excluded.preferred_hours,
           remote_collaboration = excluded.remote_collaboration,
           open_to_mentorship = excluded.open_to_mentorship,
           profile_visibility = excluded.profile_visibility,
           show_contribution_breakdown = excluded.show_contribution_breakdown,
           show_contact_links = excluded.show_contact_links,
           updated_at = excluded.updated_at`
      )
        .bind(
          auth.user.id,
          timezone,
          preferredHours,
          remoteRes.value ? 1 : 0,
          mentorRes.value ? 1 : 0,
          profileVisibility,
          contribRes.value ? 1 : 0,
          linksRes.value ? 1 : 0,
          now
        )
        .run();

      return jsonResponse(
        {
          preferences: {
            timezone,
            preferredHours,
            remoteCollaboration: remoteRes.value,
            openToMentorship: mentorRes.value,
            profileVisibility,
            showContributionBreakdown: contribRes.value,
            showContactLinks: linksRes.value,
            updatedAt: now,
          },
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) {
        return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
      }
      throw err;
    }
  }

  // (GitHub connection GET/DELETE is delegated above to workers/src/github.ts)

  // Helper lookups for project-scoped D1 routes
  const getProjectBySlug = async (slug: string) =>
    env.DB.prepare('SELECT id, slug, name, owner_id, visibility, is_draft FROM projects WHERE slug = ?')
      .bind(slug)
      .first<{
        id: string;
        slug: string;
        name: string;
        owner_id: string;
        visibility: 'public' | 'unlisted';
        is_draft: number;
      }>();

  const getMemberRole = async (projectId: string, userId: string, ownerId: string): Promise<string | null> => {
    if (ownerId === userId) return 'owner';
    const row = await env.DB.prepare(
      `SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active'`
    )
      .bind(projectId, userId)
      .first<{ role: string }>();
    return row?.role ?? null;
  };

  const isMaintainer = (role: string | null) => role === 'owner' || role === 'maintainer';

  const getOptionalUser = async (): Promise<UserRow | null> => {
    try {
      const res = await requireAuth();
      return res.user ?? null;
    } catch {
      return null;
    }
  };

  const getProjectReadContext = async (project: {
    id: string;
    owner_id: string;
  }): Promise<{
    user: UserRow | null;
    role: string | null;
    isPlatformManager: boolean;
    response: Response | null;
  }> => {
    const auth = await requireAuth();
    if (!auth.user) {
      return { user: null, role: null, isPlatformManager: false, response: auth.response };
    }
    const role = await getMemberRole(project.id, auth.user.id, project.owner_id);
    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    return { user: auth.user, role, isPlatformManager, response: null };
  };

  const slugifyTitle = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'doc';

  // --- Phase 2 (0005): Invitations ---
  if (pathname === '/api/invitations/mine' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        `SELECT i.id, i.project_id, p.slug AS project_slug, p.name AS project_name,
                i.inviter_id, u.username AS inviter_username,
                i.invitee_user_id, i.role, i.message, i.status, i.expires_at, i.responded_at, i.created_at
         FROM project_invitations i
         JOIN projects p ON p.id = i.project_id
         LEFT JOIN users u ON u.id = i.inviter_id
         WHERE i.invitee_user_id = ?
         ORDER BY i.created_at DESC
         LIMIT 50`
      )
        .bind(auth.user.id)
        .all<Record<string, unknown>>();
      const nowMs = Date.now();
      return jsonResponse(
        {
          invitations: (rows.results ?? []).map((r) => {
            const rawStatus = String(r.status);
            const expired = rawStatus === 'pending' && new Date(String(r.expires_at)).getTime() < nowMs;
            return {
              id: r.id,
              projectId: r.project_id,
              projectSlug: r.project_slug,
              projectName: r.project_name,
              inviterId: r.inviter_id,
              inviterUsername: r.inviter_username ?? 'member',
              inviteeUserId: r.invitee_user_id,
              inviteeUsername: auth.user!.username,
              inviteeDisplayName: auth.user!.display_name,
              role: r.role,
              message: r.message,
              status: expired ? 'expired' : rawStatus,
              expiresAt: r.expires_at,
              respondedAt: r.responded_at ?? null,
              createdAt: r.created_at,
            };
          }),
        },
        200,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const respondInviteMatch = /^\/api\/invitations\/([^/]+)\/respond$/.exec(pathname);
  if (respondInviteMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ decision?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const decision = String(body.data?.decision ?? '');
    if (decision !== 'accepted' && decision !== 'declined') {
      return jsonResponse({ error: 'Choose accepted or declined.' }, 400, request, env);
    }
    try {
      const inv = await env.DB.prepare(
        `SELECT id, project_id, invitee_user_id, role, status, expires_at FROM project_invitations WHERE id = ?`
      )
        .bind(decodeURIComponent(respondInviteMatch[1]))
        .first<{ id: string; project_id: string; invitee_user_id: string; role: string; status: string; expires_at: string }>();
      if (!inv || inv.invitee_user_id !== auth.user.id) {
        return jsonResponse({ error: 'Invitation not found.' }, 404, request, env);
      }
      if (inv.status !== 'pending') {
        return jsonResponse({ error: `Invitation is already ${inv.status}.` }, 409, request, env);
      }
      if (new Date(inv.expires_at).getTime() < Date.now()) {
        await env.DB.prepare(`UPDATE project_invitations SET status = 'expired' WHERE id = ?`).bind(inv.id).run();
        return jsonResponse({ error: 'This invitation has expired.' }, 410, request, env);
      }
      const now = new Date().toISOString();
      const statements = [
        env.DB.prepare(`UPDATE project_invitations SET status = ?, responded_at = ? WHERE id = ?`).bind(decision, now, inv.id),
      ];
      if (decision === 'accepted') {
        statements.push(
          env.DB.prepare(
            `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
             VALUES (?, ?, ?, ?, 'active', ?)
             ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role, membership_status = 'active'`
          ).bind(`pm-${crypto.randomUUID()}`, inv.project_id, auth.user.id, inv.role, now)
        );
      }
      await env.DB.batch(statements);
      return jsonResponse({ invitation: { id: inv.id, projectId: inv.project_id, status: decision, respondedAt: now } }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const projInvitesMatch = /^\/api\/projects\/([^/]+)\/invitations$/.exec(pathname);
  if (projInvitesMatch && (method === 'GET' || method === 'POST')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(projInvitesMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const role = await getMemberRole(project.id, auth.user.id, project.owner_id);
    if (!isMaintainer(role)) {
      return jsonResponse({ error: 'Only project owners and maintainers can manage project invitations.' }, 403, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT i.id, i.project_id, i.inviter_id, inv.username AS inviter_username,
                  i.invitee_user_id, tgt.username AS invitee_username, tgt.display_name AS invitee_display_name,
                  i.role, i.message, i.status, i.expires_at, i.responded_at, i.created_at
           FROM project_invitations i
           LEFT JOIN users inv ON inv.id = i.inviter_id
           LEFT JOIN users tgt ON tgt.id = i.invitee_user_id
           WHERE i.project_id = ?
           ORDER BY i.created_at DESC
           LIMIT 100`
        )
          .bind(project.id)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            invitations: (rows.results ?? []).map((r) => ({
              id: r.id,
              projectId: r.project_id,
              projectSlug: project.slug,
              projectName: project.name,
              inviterId: r.inviter_id,
              inviterUsername: r.inviter_username ?? 'member',
              inviteeUserId: r.invitee_user_id,
              inviteeUsername: r.invitee_username ?? 'member',
              inviteeDisplayName: r.invitee_display_name ?? 'Member',
              role: r.role,
              message: r.message,
              status: r.status,
              expiresAt: r.expires_at,
              respondedAt: r.responded_at ?? null,
              createdAt: r.created_at,
            })),
          },
          200,
          request,
          env,
          { noStore: true }
        );
      }
      const body = await readJsonBody<{ inviteeUserId?: string; role?: string; message?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const inviteeUserId = String(body.data?.inviteeUserId ?? '').trim();
      const invRole = String(body.data?.role ?? 'contributor').trim();
      const message = String(body.data?.message ?? '').trim().slice(0, 500);
      if (!inviteeUserId || !['maintainer', 'reviewer', 'contributor', 'designer', 'researcher', 'viewer'].includes(invRole)) {
        return jsonResponse({ error: 'Invalid invitation payload.' }, 400, request, env);
      }
      const invitee = await env.DB.prepare(
        `SELECT id, username, display_name FROM users WHERE id = ? AND deactivated_at IS NULL`
      )
        .bind(inviteeUserId)
        .first<{ id: string; username: string; display_name: string }>();
      if (!invitee) return jsonResponse({ error: 'Invited user not found.' }, 404, request, env);
      const existingRole = await getMemberRole(project.id, invitee.id, project.owner_id);
      if (existingRole) {
        return jsonResponse({ error: 'That user is already an active member of this project.' }, 409, request, env);
      }
      const pending = await env.DB.prepare(
        `SELECT id FROM project_invitations WHERE project_id = ? AND invitee_user_id = ? AND status = 'pending'`
      )
        .bind(project.id, invitee.id)
        .first<{ id: string }>();
      if (pending) {
        return jsonResponse({ error: 'An active pending invitation already exists for this user.' }, 409, request, env);
      }
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
      const id = `inv-${crypto.randomUUID()}`;
      await env.DB.prepare(
        `INSERT INTO project_invitations (id, project_id, inviter_id, invitee_user_id, role, message, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      )
        .bind(id, project.id, auth.user.id, invitee.id, invRole, message, expiresAt, now.toISOString())
        .run();
      return jsonResponse(
        {
          invitation: {
            id,
            projectId: project.id,
            projectSlug: project.slug,
            projectName: project.name,
            inviterId: auth.user.id,
            inviterUsername: auth.user.username,
            inviteeUserId: invitee.id,
            inviteeUsername: invitee.username,
            inviteeDisplayName: invitee.display_name,
            role: invRole,
            message,
            status: 'pending',
            expiresAt,
            respondedAt: null,
            createdAt: now.toISOString(),
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const projInviteItemMatch = /^\/api\/projects\/([^/]+)\/invitations\/([^/]+)$/.exec(pathname);
  if (projInviteItemMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(projInviteItemMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    if (!isMaintainer(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
      return jsonResponse({ error: 'Only project owners and maintainers can withdraw invitations.' }, 403, request, env, { noStore: true });
    }
    try {
      const now = new Date().toISOString();
      const res = await env.DB.prepare(
        `UPDATE project_invitations SET status = 'withdrawn', responded_at = ? WHERE id = ? AND project_id = ?`
      )
        .bind(now, decodeURIComponent(projInviteItemMatch[2]), project.id)
        .run();
      if (!Number(res.meta?.changes ?? 0)) {
        return jsonResponse({ error: 'Invitation not found.' }, 404, request, env);
      }
      return jsonResponse({ invitation: { id: decodeURIComponent(projInviteItemMatch[2]), status: 'withdrawn', respondedAt: now } }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  // --- Phase 2 (0005): Discussion reactions ---
  const discReactionsMatch = /^\/api\/projects\/([^/]+)\/discussions\/reactions$/.exec(pathname);
  if (discReactionsMatch && method === 'GET') {
    const project = await getProjectBySlug(decodeURIComponent(discReactionsMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const viewer = readContext.user;
    try {
      const rows = await env.DB.prepare(
        `SELECT r.discussion_id, r.user_id, r.reaction
         FROM discussion_reactions r
         JOIN project_discussions d ON d.id = r.discussion_id
         WHERE d.project_id = ?`
      )
        .bind(project.id)
        .all<{ discussion_id: string; user_id: string; reaction: string }>();
      const byDiscussion: Record<string, Record<string, { count: number; mine: boolean }>> = {};
      for (const r of rows.results ?? []) {
        const entry = byDiscussion[r.discussion_id] ?? {};
        const cur = entry[r.reaction] ?? { count: 0, mine: false };
        cur.count += 1;
        if (viewer && r.user_id === viewer.id) cur.mine = true;
        entry[r.reaction] = cur;
        byDiscussion[r.discussion_id] = entry;
      }
      return jsonResponse({ reactions: byDiscussion }, 200, request, env, { noStore: Boolean(viewer) });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const discReactMatch = /^\/api\/projects\/([^/]+)\/discussions\/([^/]+)\/react$/.exec(pathname);
  if (discReactMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(discReactMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const membershipRole = await getMemberRole(project.id, auth.user.id, project.owner_id);
    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (project.is_draft === 1 && !membershipRole && !isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const discussionId = decodeURIComponent(discReactMatch[2]);
    const disc = await env.DB.prepare(
      `SELECT id FROM project_discussions WHERE id = ? AND project_id = ?`
    )
      .bind(discussionId, project.id)
      .first<{ id: string }>();
    if (!disc) return jsonResponse({ error: 'Discussion not found.' }, 404, request, env);
    const body = await readJsonBody<{ reaction?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const reaction = String(body.data?.reaction ?? '');
    if (!['helpful', 'agree', 'rocket', 'eyes'].includes(reaction)) {
      return jsonResponse({ error: 'Invalid reaction.' }, 400, request, env);
    }
    try {
      const existing = await env.DB.prepare(
        `SELECT id FROM discussion_reactions WHERE discussion_id = ? AND user_id = ? AND reaction = ?`
      )
        .bind(discussionId, auth.user.id, reaction)
        .first<{ id: string }>();
      let active = false;
      if (existing) {
        await env.DB.prepare('DELETE FROM discussion_reactions WHERE id = ?').bind(existing.id).run();
      } else {
        await env.DB.prepare(
          `INSERT INTO discussion_reactions (id, discussion_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?, ?)`
        )
          .bind(`rx-${crypto.randomUUID()}`, discussionId, auth.user.id, reaction, new Date().toISOString())
          .run();
        active = true;
      }
      const countRow = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM discussion_reactions WHERE discussion_id = ? AND reaction = ?`
      )
        .bind(discussionId, reaction)
        .first<{ cnt: number }>();
      return jsonResponse({ reaction, active, count: Number(countRow?.cnt ?? 0) }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  // --- Phase 2 (0005): Contributor onboarding checklists ---
  const onboardingMatch = /^\/api\/projects\/([^/]+)\/onboarding$/.exec(pathname);
  if (onboardingMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(onboardingMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const viewer = await getOptionalUser();
        const itemsRes = await env.DB.prepare(
          `SELECT id, project_id, title, description, sort_order, is_required, created_at
           FROM onboarding_items WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC`
        )
          .bind(project.id)
          .all<{ id: string; project_id: string; title: string; description: string; sort_order: number; is_required: number; created_at: string }>();
        const doneSet = new Set<string>();
        if (viewer) {
          const progRes = await env.DB.prepare(
            `SELECT p.item_id FROM onboarding_progress p
             JOIN onboarding_items i ON i.id = p.item_id
             WHERE i.project_id = ? AND p.user_id = ?`
          )
            .bind(project.id, viewer.id)
            .all<{ item_id: string }>();
          for (const r of progRes.results ?? []) doneSet.add(r.item_id);
        }
        return jsonResponse(
          {
            items: (itemsRes.results ?? []).map((i) => ({
              id: i.id,
              projectId: i.project_id,
              title: i.title,
              description: i.description,
              sortOrder: Number(i.sort_order),
              isRequired: Boolean(i.is_required),
              createdAt: i.created_at,
              completedByMe: doneSet.has(i.id),
            })),
          },
          200,
          request,
          env,
          { noStore: Boolean(viewer) }
        );
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!isMaintainer(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Only project owners and maintainers can customize onboarding items.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ title?: string; description?: string; isRequired?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const title = String(body.data?.title ?? '').trim().slice(0, 140);
      const description = String(body.data?.description ?? '').trim().slice(0, 500);
      if (title.length < 3) return jsonResponse({ error: 'Provide an onboarding item title (3+ chars).' }, 400, request, env);
      const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM onboarding_items WHERE project_id = ?')
        .bind(project.id)
        .first<{ cnt: number }>();
      const id = `onb-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const sortOrder = Number(countRow?.cnt ?? 0);
      const isRequired = body.data?.isRequired === false ? 0 : 1;
      await env.DB.prepare(
        `INSERT INTO onboarding_items (id, project_id, title, description, sort_order, is_required, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, project.id, title, description, sortOrder, isRequired, now)
        .run();
      return jsonResponse(
        {
          item: {
            id,
            projectId: project.id,
            title,
            description,
            sortOrder,
            isRequired: Boolean(isRequired),
            createdAt: now,
            completedByMe: false,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const onboardingToggleMatch = /^\/api\/projects\/([^/]+)\/onboarding\/([^/]+)\/toggle$/.exec(pathname);
  if (onboardingToggleMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(onboardingToggleMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const membershipRole = await getMemberRole(project.id, auth.user.id, project.owner_id);
    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (project.is_draft === 1 && !membershipRole && !isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const itemId = decodeURIComponent(onboardingToggleMatch[2]);
    try {
      const item = await env.DB.prepare(
        `SELECT id FROM onboarding_items WHERE id = ? AND project_id = ?`
      )
        .bind(itemId, project.id)
        .first<{ id: string }>();
      if (!item) return jsonResponse({ error: 'Onboarding item not found.' }, 404, request, env);
      const existing = await env.DB.prepare(
        `SELECT id FROM onboarding_progress WHERE item_id = ? AND user_id = ?`
      )
        .bind(itemId, auth.user.id)
        .first<{ id: string }>();
      let completed = false;
      if (existing) {
        await env.DB.prepare('DELETE FROM onboarding_progress WHERE id = ?').bind(existing.id).run();
      } else {
        await env.DB.prepare(
          `INSERT INTO onboarding_progress (id, item_id, user_id, completed_at) VALUES (?, ?, ?, ?)`
        )
          .bind(`opg-${crypto.randomUUID()}`, itemId, auth.user.id, new Date().toISOString())
          .run();
        completed = true;
      }
      return jsonResponse({ itemId, completed }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  // Update or archive a single project document (preview and Worker parity).
  const docsItemMatch = /^\/api\/projects\/([^/]+)\/docs\/([^/]+)$/.exec(pathname);
  if (docsItemMatch && method === 'PATCH') {
    let projectSlug: string;
    let docId: string;
    try {
      projectSlug = decodeURIComponent(docsItemMatch[1]);
      docId = decodeURIComponent(docsItemMatch[2]);
    } catch {
      return jsonResponse({ error: 'Invalid document route.' }, 400, request, env, { noStore: true });
    }
    const project = await getProjectBySlug(projectSlug);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);

    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
      return jsonResponse({ error: 'Join this project before editing documentation.' }, 403, request, env, { noStore: true });
    }

    const body = await readJsonBody<Record<string, unknown>>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const data = body.data ?? {};
    const hasSection = Object.hasOwn(data, 'section');
    const hasTitle = Object.hasOwn(data, 'title');
    const hasContent = Object.hasOwn(data, 'contentMarkdown');
    const hasArchived = Object.hasOwn(data, 'archived');
    if (!hasSection && !hasTitle && !hasContent && !hasArchived) {
      return jsonResponse({ error: 'Provide at least one document field to update.' }, 400, request, env, { noStore: true });
    }

    let section: string | undefined;
    let title: string | undefined;
    let contentMarkdown: string | undefined;
    if (hasSection) {
      if (typeof data.section !== 'string' || data.section.trim().length < 1 || data.section.trim().length > 48) {
        return jsonResponse({ error: 'Document section must be 1–48 characters.' }, 400, request, env, { noStore: true });
      }
      section = data.section.trim();
    }
    if (hasTitle) {
      if (typeof data.title !== 'string' || data.title.trim().length < 2 || data.title.trim().length > 120) {
        return jsonResponse({ error: 'Document title must be 2–120 characters.' }, 400, request, env, { noStore: true });
      }
      title = data.title.trim();
    }
    if (hasContent) {
      if (typeof data.contentMarkdown !== 'string' || data.contentMarkdown.length > 20_000) {
        return jsonResponse({ error: 'Document content must be text up to 20,000 characters.' }, 400, request, env, { noStore: true });
      }
      contentMarkdown = data.contentMarkdown;
    }
    if (hasArchived && typeof data.archived !== 'boolean') {
      return jsonResponse({ error: 'The archived field must be a boolean.' }, 400, request, env, { noStore: true });
    }

    try {
      const existing = await env.DB.prepare(
        'SELECT d.id, d.project_id, d.section, d.title, d.slug, d.content_markdown, ' +
        'd.sort_order, d.author_id, u.username AS author_username, d.archived_at, d.created_at, d.updated_at ' +
        'FROM project_documents d LEFT JOIN users u ON u.id = d.author_id ' +
        'WHERE d.id = ? AND d.project_id = ?',
      ).bind(docId, project.id).first<Record<string, unknown>>();
      if (!existing) return jsonResponse({ error: 'Document not found.' }, 404, request, env, { noStore: true });

      const now = new Date().toISOString();
      const archivedAt = hasArchived
        ? (data.archived === true ? now : null)
        : (existing.archived_at ? String(existing.archived_at) : null);
      await env.DB.prepare(
        'UPDATE project_documents SET section = ?, title = ?, content_markdown = ?, archived_at = ?, ' +
        'updated_by_user_id = ?, updated_at = ? WHERE id = ? AND project_id = ?',
      ).bind(
        section ?? String(existing.section),
        title ?? String(existing.title),
        contentMarkdown ?? String(existing.content_markdown ?? ''),
        archivedAt,
        auth.user.id,
        now,
        docId,
        project.id,
      ).run();

      const updated = await env.DB.prepare(
        'SELECT d.id, d.project_id, d.section, d.title, d.slug, d.content_markdown, ' +
        'd.sort_order, d.author_id, u.username AS author_username, d.archived_at, d.created_at, d.updated_at ' +
        'FROM project_documents d LEFT JOIN users u ON u.id = d.author_id ' +
        'WHERE d.id = ? AND d.project_id = ?',
      ).bind(docId, project.id).first<Record<string, unknown>>();
      if (!updated) return jsonResponse({ error: 'Document could not be updated.' }, 500, request, env, { noStore: true });
      return jsonResponse({
        doc: {
          id: updated.id,
          projectId: updated.project_id,
          section: updated.section,
          title: updated.title,
          slug: updated.slug,
          contentMarkdown: updated.content_markdown,
          sortOrder: Number(updated.sort_order),
          authorId: updated.author_id,
          authorUsername: updated.author_username ?? 'member',
          archivedAt: updated.archived_at ?? null,
          createdAt: updated.created_at,
          updatedAt: updated.updated_at,
        },
      }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  // --- Phase 3 (0006): Docs, ADRs, RFCs, Changelog ---
  const docsMatch = /^\/api\/projects\/([^/]+)\/docs$/.exec(pathname);
  if (docsMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(docsMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT d.id, d.project_id, d.section, d.title, d.slug, d.content_markdown, d.sort_order,
                  d.author_id, u.username AS author_username, d.archived_at, d.created_at, d.updated_at
           FROM project_documents d
           LEFT JOIN users u ON u.id = d.author_id
           WHERE d.project_id = ? AND d.archived_at IS NULL
           ORDER BY d.section ASC, d.sort_order ASC, d.updated_at DESC`
        )
          .bind(project.id)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            docs: (rows.results ?? []).map((r) => ({
              id: r.id,
              projectId: r.project_id,
              section: r.section,
              title: r.title,
              slug: r.slug,
              contentMarkdown: r.content_markdown,
              sortOrder: Number(r.sort_order),
              authorId: r.author_id,
              authorUsername: r.author_username ?? 'member',
              archivedAt: r.archived_at ?? null,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            })),
          },
          200,
          request,
          env
        );
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Join this project before creating documentation.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ section?: string; title?: string; contentMarkdown?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const section = String(body.data?.section ?? 'Overview').trim().slice(0, 60) || 'Overview';
      const title = String(body.data?.title ?? '').trim().slice(0, 140);
      const contentMarkdown = String(body.data?.contentMarkdown ?? '').slice(0, 20000);
      if (title.length < 2) return jsonResponse({ error: 'Document title is required.' }, 400, request, env);
      const id = `doc-${crypto.randomUUID()}`;
      const slug = `${slugifyTitle(title)}-${id.slice(-4)}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO project_documents (id, project_id, section, title, slug, content_markdown, sort_order, author_id, updated_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
        .bind(id, project.id, section, title, slug, contentMarkdown, auth.user.id, auth.user.id, now, now)
        .run();
      return jsonResponse(
        {
          doc: {
            id,
            projectId: project.id,
            section,
            title,
            slug,
            contentMarkdown,
            sortOrder: 0,
            authorId: auth.user.id,
            authorUsername: auth.user.username,
            archivedAt: null,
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
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  const adrsMatch = /^\/api\/projects\/([^/]+)\/adrs$/.exec(pathname);
  if (adrsMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(adrsMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT * FROM project_adrs WHERE project_id = ? ORDER BY adr_number DESC`
        )
          .bind(project.id)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            adrs: (rows.results ?? []).map((r) => ({
              id: r.id,
              projectId: r.project_id,
              adrNumber: Number(r.adr_number),
              title: r.title,
              status: r.status,
              context: r.context,
              problem: r.problem,
              decision: r.decision,
              alternatives: r.alternatives,
              consequences: r.consequences,
              authorId: r.author_id,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            })),
          },
          200,
          request,
          env
        );
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Join this project before adding an ADR.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{
        title?: string; status?: string; context?: string; problem?: string; decision?: string; alternatives?: string; consequences?: string;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const title = String(body.data?.title ?? '').trim().slice(0, 140);
      if (title.length < 3) return jsonResponse({ error: 'ADR title is required.' }, 400, request, env);
      const status = ['proposed', 'accepted', 'deprecated', 'superseded'].includes(String(body.data?.status ?? 'proposed'))
        ? String(body.data?.status ?? 'proposed')
        : 'proposed';
      const maxRow = await env.DB.prepare(
        `SELECT COALESCE(MAX(adr_number), 0) AS max_num FROM project_adrs WHERE project_id = ?`
      )
        .bind(project.id)
        .first<{ max_num: number }>();
      const adrNumber = Number(maxRow?.max_num ?? 0) + 1;
      const id = `adr-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO project_adrs (id, project_id, adr_number, title, status, context, problem, decision, alternatives, consequences, author_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id, project.id, adrNumber, title, status,
          String(body.data?.context ?? '').slice(0, 4000),
          String(body.data?.problem ?? '').slice(0, 4000),
          String(body.data?.decision ?? '').slice(0, 4000),
          String(body.data?.alternatives ?? '').slice(0, 4000),
          String(body.data?.consequences ?? '').slice(0, 4000),
          auth.user.id, now, now
        )
        .run();
      return jsonResponse(
        {
          adr: {
            id, projectId: project.id, adrNumber, title, status,
            context: String(body.data?.context ?? '').slice(0, 4000),
            problem: String(body.data?.problem ?? '').slice(0, 4000),
            decision: String(body.data?.decision ?? '').slice(0, 4000),
            alternatives: String(body.data?.alternatives ?? '').slice(0, 4000),
            consequences: String(body.data?.consequences ?? '').slice(0, 4000),
            authorId: auth.user.id, createdAt: now, updatedAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  const rfcsMatch = /^\/api\/projects\/([^/]+)\/rfcs$/.exec(pathname);
  if (rfcsMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(rfcsMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT * FROM project_rfcs
           WHERE project_id = ? AND (status <> 'draft' OR ? = 1)
           ORDER BY created_at DESC`
        )
          .bind(project.id, readContext.role !== null || readContext.isPlatformManager ? 1 : 0)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            rfcs: (rows.results ?? []).map((r) => ({
              id: r.id,
              projectId: r.project_id,
              title: r.title,
              summary: r.summary,
              bodyMarkdown: r.body_markdown,
              status: r.status,
              authorId: r.author_id,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            })),
          },
          200,
          request,
          env
        );
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Join this project before submitting an RFC.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ title?: string; summary?: string; bodyMarkdown?: string; status?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const title = String(body.data?.title ?? '').trim().slice(0, 160);
      if (title.length < 3) return jsonResponse({ error: 'RFC title is required.' }, 400, request, env);
      const status = ['draft', 'open', 'accepted', 'rejected', 'withdrawn'].includes(String(body.data?.status ?? 'draft'))
        ? String(body.data?.status ?? 'draft')
        : 'draft';
      const id = `rfc-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const summary = String(body.data?.summary ?? '').slice(0, 500);
      const bodyMarkdown = String(body.data?.bodyMarkdown ?? '').slice(0, 20000);
      await env.DB.prepare(
        `INSERT INTO project_rfcs (id, project_id, title, summary, body_markdown, status, author_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, project.id, title, summary, bodyMarkdown, status, auth.user.id, now, now)
        .run();
      return jsonResponse(
        { rfc: { id, projectId: project.id, title, summary, bodyMarkdown, status, authorId: auth.user.id, createdAt: now, updatedAt: now } },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  // Maintainers can update ADR lifecycle status.
  const adrItemMatch = /^\/api\/projects\/([^/]+)\/adrs\/([^/]+)$/.exec(pathname);
  if (adrItemMatch) {
    if (method !== 'PATCH') return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    let projectSlug: string;
    let adrId: string;
    try {
      projectSlug = decodeURIComponent(adrItemMatch[1]);
      adrId = decodeURIComponent(adrItemMatch[2]);
    } catch {
      return jsonResponse({ error: 'Invalid ADR route.' }, 400, request, env, { noStore: true });
    }
    const project = await getProjectBySlug(projectSlug);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const role = await getMemberRole(project.id, auth.user.id, project.owner_id);
    if (!isMaintainer(role)) {
      return jsonResponse({ error: 'Only maintainers can update ADR lifecycle status.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ status?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const status = String(body.data?.status ?? '');
    if (!['proposed', 'accepted', 'deprecated', 'superseded'].includes(status)) {
      return jsonResponse({ error: 'Invalid ADR status.' }, 400, request, env, { noStore: true });
    }
    try {
      const existing = await env.DB.prepare(
        'SELECT id FROM project_adrs WHERE id = ? AND project_id = ?',
      ).bind(adrId, project.id).first<{ id: string }>();
      if (!existing) return jsonResponse({ error: 'ADR not found.' }, 404, request, env, { noStore: true });
      const now = new Date().toISOString();
      await env.DB.prepare(
        'UPDATE project_adrs SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?',
      ).bind(status, now, adrId, project.id).run();
      const updated = await env.DB.prepare(
        'SELECT * FROM project_adrs WHERE id = ? AND project_id = ?',
      ).bind(adrId, project.id).first<Record<string, unknown>>();
      if (!updated) return jsonResponse({ error: 'ADR could not be updated.' }, 500, request, env, { noStore: true });
      return jsonResponse({
        adr: {
          id: updated.id,
          projectId: updated.project_id,
          adrNumber: Number(updated.adr_number),
          title: updated.title,
          status: updated.status,
          context: updated.context,
          problem: updated.problem,
          decision: updated.decision,
          alternatives: updated.alternatives,
          consequences: updated.consequences,
          authorId: updated.author_id,
          createdAt: updated.created_at,
          updatedAt: updated.updated_at,
        },
      }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  // Maintainers can update RFC lifecycle status.
  const rfcItemMatch = /^\/api\/projects\/([^/]+)\/rfcs\/([^/]+)$/.exec(pathname);
  if (rfcItemMatch) {
    if (method !== 'PATCH') return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    let projectSlug: string;
    let rfcId: string;
    try {
      projectSlug = decodeURIComponent(rfcItemMatch[1]);
      rfcId = decodeURIComponent(rfcItemMatch[2]);
    } catch {
      return jsonResponse({ error: 'Invalid RFC route.' }, 400, request, env, { noStore: true });
    }
    const project = await getProjectBySlug(projectSlug);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const role = await getMemberRole(project.id, auth.user.id, project.owner_id);
    if (!isMaintainer(role)) {
      return jsonResponse({ error: 'Only maintainers can update RFC status.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ status?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const status = String(body.data?.status ?? '');
    if (!['draft', 'open', 'accepted', 'rejected', 'withdrawn'].includes(status)) {
      return jsonResponse({ error: 'Invalid RFC status.' }, 400, request, env, { noStore: true });
    }
    try {
      const existing = await env.DB.prepare(
        'SELECT id FROM project_rfcs WHERE id = ? AND project_id = ?',
      ).bind(rfcId, project.id).first<{ id: string }>();
      if (!existing) return jsonResponse({ error: 'RFC not found.' }, 404, request, env, { noStore: true });
      const now = new Date().toISOString();
      await env.DB.prepare(
        'UPDATE project_rfcs SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?',
      ).bind(status, now, rfcId, project.id).run();
      const updated = await env.DB.prepare(
        'SELECT * FROM project_rfcs WHERE id = ? AND project_id = ?',
      ).bind(rfcId, project.id).first<Record<string, unknown>>();
      if (!updated) return jsonResponse({ error: 'RFC could not be updated.' }, 500, request, env, { noStore: true });
      return jsonResponse({
        rfc: {
          id: updated.id,
          projectId: updated.project_id,
          title: updated.title,
          summary: updated.summary,
          bodyMarkdown: updated.body_markdown,
          status: updated.status,
          authorId: updated.author_id,
          createdAt: updated.created_at,
          updatedAt: updated.updated_at,
        },
      }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  const changelogMatch = /^\/api\/projects\/([^/]+)\/changelog$/.exec(pathname);
  if (changelogMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(changelogMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT * FROM project_changelog WHERE project_id = ? ORDER BY published_at DESC, created_at DESC`
        )
          .bind(project.id)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            entries: (rows.results ?? []).map((r) => ({
              id: r.id,
              projectId: r.project_id,
              versionLabel: r.version_label,
              title: r.title,
              summary: r.summary,
              kind: r.kind,
              source: r.source,
              publishedAt: r.published_at,
              authorId: r.author_id,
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
      if (!isMaintainer(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Only maintainers can publish changelog entries.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ versionLabel?: string; title?: string; summary?: string; kind?: string; publishedAt?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const versionLabel = String(body.data?.versionLabel ?? '').trim().slice(0, 40);
      const title = String(body.data?.title ?? '').trim().slice(0, 140);
      if (!versionLabel || title.length < 3) {
        return jsonResponse({ error: 'Version label and title are required.' }, 400, request, env);
      }
      const kind = ['feature', 'fix', 'breaking', 'docs', 'maintenance', 'release'].includes(String(body.data?.kind ?? 'feature'))
        ? String(body.data?.kind ?? 'feature')
        : 'feature';
      const now = new Date().toISOString();
      const publishedAt = body.data?.publishedAt && /^\d{4}-\d{2}-\d{2}/.test(body.data.publishedAt)
        ? body.data.publishedAt.slice(0, 10)
        : now.slice(0, 10);
      const summary = String(body.data?.summary ?? '').slice(0, 2000);
      const id = `chg-${crypto.randomUUID()}`;
      await env.DB.prepare(
        `INSERT INTO project_changelog (id, project_id, version_label, title, summary, kind, source, published_at, author_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`
      )
        .bind(id, project.id, versionLabel, title, summary, kind, publishedAt, auth.user.id, now)
        .run();
      return jsonResponse(
        { entry: { id, projectId: project.id, versionLabel, title, summary, kind, source: 'manual', publishedAt, authorId: auth.user.id, createdAt: now } },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  // --- Phase 4/6 (0007): Project GitHub repo link & async team updates ---
  const ghLinkMatch = /^\/api\/projects\/([^/]+)\/github\/link$/.exec(pathname);
  if (ghLinkMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(ghLinkMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const configured = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
    try {
      if (method === 'GET') {
        const row = await env.DB.prepare(
          `SELECT project_id, owner, repo_name, repo_url, sync_status, updated_at FROM github_repositories WHERE project_id = ?`
        )
          .bind(project.id)
          .first<{ project_id: string; owner: string; repo_name: string; repo_url: string; sync_status: string; updated_at: string }>();
        return jsonResponse(
          {
            configured,
            linkedRepo: row
              ? {
                  projectId: row.project_id,
                  owner: row.owner,
                  repo: row.repo_name,
                  repoUrl: row.repo_url,
                  syncStatus: row.sync_status,
                  linkedAt: row.updated_at,
                }
              : null,
            syncAvailable: configured,
            ciStatus: 'unavailable',
            ciMessage: configured
              ? 'GitHub credentials detected. Live CI sync requires webhook configuration.'
              : 'GitHub OAuth credentials are not configured. Repository URLs are stored without fabricated PR, star, or CI metrics.',
          },
          200,
          request,
          env
        );
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!isMaintainer(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Only project owners and maintainers can link repositories.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ repoUrl?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const repo = parseGithubRepoUrl(String(body.data?.repoUrl ?? ''));
      if (!repo) {
        return jsonResponse({ error: 'Enter a valid https://github.com/owner/repository URL.' }, 400, request, env);
      }
      const now = new Date().toISOString();
      const syncStatus = configured ? 'linked' : 'unconfigured';
      await env.DB.prepare(
        `INSERT INTO github_repositories (id, project_id, owner, repo_name, repo_url, sync_status, linked_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET owner = excluded.owner, repo_name = excluded.repo_name, repo_url = excluded.repo_url, sync_status = excluded.sync_status, linked_by_user_id = excluded.linked_by_user_id, updated_at = excluded.updated_at`
      )
        .bind(`ghr-${crypto.randomUUID()}`, project.id, repo.owner, repo.repo, repo.canonicalUrl, syncStatus, auth.user.id, now, now)
        .run();
      return jsonResponse(
        {
          linkedRepo: {
            projectId: project.id,
            owner: repo.owner,
            repo: repo.repo,
            repoUrl: repo.canonicalUrl,
            syncStatus,
            linkedAt: now,
          },
          note: 'Repository link saved. Incoming webhook deliveries will be verified once configured.',
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
      throw err;
    }
  }

  const updatesMatch = /^\/api\/projects\/([^/]+)\/updates$/.exec(pathname);
  if (updatesMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(updatesMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (!readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Join this project before viewing async team updates.' }, 403, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT u.id, u.project_id, u.user_id, usr.username, usr.display_name,
                  u.completed_summary, u.working_on_summary, u.blocked_summary, u.needs_help, u.created_at
           FROM async_team_updates u
           LEFT JOIN users usr ON usr.id = u.user_id
           WHERE u.project_id = ?
           ORDER BY u.created_at DESC
           LIMIT 60`
        )
          .bind(project.id)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            updates: (rows.results ?? []).map((r) => ({
              id: r.id,
              projectId: r.project_id,
              userId: r.user_id,
              username: r.username ?? 'member',
              displayName: r.display_name ?? 'Member',
              completedSummary: r.completed_summary,
              workingOnSummary: r.working_on_summary,
              blockedSummary: r.blocked_summary,
              needsHelp: Boolean(r.needs_help),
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
      if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Join this project before posting async team updates.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ completedSummary?: string; workingOnSummary?: string; blockedSummary?: string; needsHelp?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const completedSummary = String(body.data?.completedSummary ?? '').trim().slice(0, 600);
      const workingOnSummary = String(body.data?.workingOnSummary ?? '').trim().slice(0, 600);
      const blockedSummary = String(body.data?.blockedSummary ?? '').trim().slice(0, 600);
      const needsHelp = body.data?.needsHelp ? 1 : 0;
      if (!completedSummary && !workingOnSummary && !blockedSummary) {
        return jsonResponse({ error: 'Include at least one summary line (completed, working on, or blocked).' }, 400, request, env);
      }
      const id = `upd-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO async_team_updates (id, project_id, user_id, completed_summary, working_on_summary, blocked_summary, needs_help, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, project.id, auth.user.id, completedSummary, workingOnSummary, blockedSummary, needsHelp, now)
        .run();
      return jsonResponse(
        {
          update: {
            id,
            projectId: project.id,
            userId: auth.user.id,
            username: auth.user.username,
            displayName: auth.user.display_name,
            completedSummary,
            workingOnSummary,
            blockedSummary,
            needsHelp: Boolean(needsHelp),
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0007_phase4_5_6_platform.sql');
      throw err;
    }
  }

  // Phase 2: Task dependencies (GET /tasks/dependencies, POST /tasks/:taskId/dependencies, DELETE /tasks/:taskId/dependencies/:depId)
  const taskDepsListMatch = /^\/api\/projects\/([^/]+)\/tasks\/dependencies$/.exec(pathname);
  if (taskDepsListMatch && method === 'GET') {
    const slug = decodeURIComponent(taskDepsListMatch[1]);
    const project = await getProjectBySlug(slug);
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      const [tasksRes, depsRes] = await Promise.all([
        env.DB.prepare('SELECT id, status FROM project_tasks WHERE project_id = ?')
          .bind(project.id)
          .all<{ id: string; status: string }>(),
        env.DB.prepare('SELECT * FROM task_dependencies WHERE project_id = ? ORDER BY created_at ASC')
          .bind(project.id)
          .all<{
            id: string;
            project_id: string;
            task_id: string;
            depends_on_task_id: string;
            created_by_user_id: string | null;
            created_at: string;
          }>(),
      ]);
      const edges = depsRes.results.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        taskId: r.task_id,
        dependsOnTaskId: r.depends_on_task_id,
        createdByUserId: r.created_by_user_id,
        createdAt: r.created_at,
      }));
      const statusMap = new Map(tasksRes.results.map((t) => [t.id, t.status]));
      const blockingByTask: Record<string, { blocked: boolean; blockerIds: string[]; incompleteBlockerIds: string[] }> = {};
      for (const t of tasksRes.results) {
        blockingByTask[t.id] = getTaskBlockingState(t.id, edges, statusMap);
      }
      let watchedTaskIds: string[] = [];
      if (readContext.user && tasksRes.results.length > 0) {
        const wRes = await env.DB.prepare(
          `SELECT tw.task_id FROM task_watchers tw
           JOIN project_tasks pt ON pt.id = tw.task_id
           WHERE pt.project_id = ? AND tw.user_id = ?`
        ).bind(project.id, readContext.user.id).all<{ task_id: string }>();
        watchedTaskIds = wRes.results.map((r) => r.task_id);
      }
      return jsonResponse({ dependencies: edges, blockingByTask, watchedTaskIds }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const taskDepCreateMatch = /^\/api\/projects\/([^/]+)\/tasks\/([^/]+)\/dependencies$/.exec(pathname);
  if (taskDepCreateMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(taskDepCreateMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
      return jsonResponse({ error: 'Join this project before editing task dependencies.' }, 403, request, env, { noStore: true });
    }
    const taskId = decodeURIComponent(taskDepCreateMatch[2]);
    const body = await readJsonBody<{ dependsOnTaskId?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const dependsOnTaskId = String(body.data?.dependsOnTaskId ?? '').trim();
    if (!dependsOnTaskId) return jsonResponse({ error: 'Select a valid blocker task.' }, 400, request, env);
    try {
      const tasksRes = await env.DB.prepare('SELECT id FROM project_tasks WHERE project_id = ?')
        .bind(project.id)
        .all<{ id: string }>();
      const validIds = new Set(tasksRes.results.map((t) => t.id));
      if (!validIds.has(taskId) || !validIds.has(dependsOnTaskId)) {
        return jsonResponse({ error: 'Both tasks must belong to the same project.' }, 400, request, env);
      }
      const existingRes = await env.DB.prepare('SELECT id, task_id, depends_on_task_id FROM task_dependencies WHERE project_id = ?')
        .bind(project.id)
        .all<{ id: string; task_id: string; depends_on_task_id: string }>();
      const edges = existingRes.results.map((r) => ({ id: r.id, projectId: project.id, taskId: r.task_id, dependsOnTaskId: r.depends_on_task_id, createdByUserId: null, createdAt: '' }));
      if (wouldCreateTaskCycle(edges, taskId, dependsOnTaskId)) {
        return jsonResponse({ error: 'Cannot add dependency: this creates a self-link or circular dependency.' }, 409, request, env);
      }
      if (edges.some((e) => e.taskId === taskId && e.dependsOnTaskId === dependsOnTaskId)) {
        return jsonResponse({ error: 'This dependency already exists.' }, 409, request, env);
      }
      const id = `dep-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO task_dependencies (id, project_id, task_id, depends_on_task_id, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(id, project.id, taskId, dependsOnTaskId, auth.user.id, now).run();
      return jsonResponse(
        {
          dependency: {
            id,
            projectId: project.id,
            taskId,
            dependsOnTaskId,
            createdByUserId: auth.user.id,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  const taskDepDeleteMatch = /^\/api\/projects\/([^/]+)\/tasks\/([^/]+)\/dependencies\/([^/]+)$/.exec(pathname);
  if (taskDepDeleteMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(taskDepDeleteMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    if (!(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
      return jsonResponse({ error: 'Join this project before removing dependencies.' }, 403, request, env, { noStore: true });
    }
    const taskId = decodeURIComponent(taskDepDeleteMatch[2]);
    const depId = decodeURIComponent(taskDepDeleteMatch[3]);
    try {
      const res = await env.DB.prepare(
        'DELETE FROM task_dependencies WHERE id = ? AND project_id = ? AND task_id = ?'
      ).bind(depId, project.id, taskId).run();
      if (!Number(res.meta?.changes ?? 0)) {
        return jsonResponse({ error: 'Dependency not found.' }, 404, request, env);
      }
      return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  // Phase 2: Task watch toggle (POST /tasks/:taskId/watch)
  const taskWatchMatch = /^\/api\/projects\/([^/]+)\/tasks\/([^/]+)\/watch$/.exec(pathname);
  if (taskWatchMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(taskWatchMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const membershipRole = await getMemberRole(project.id, auth.user.id, project.owner_id);
    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (project.is_draft === 1 && !membershipRole && !isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const taskId = decodeURIComponent(taskWatchMatch[2]);
    const task = await env.DB.prepare('SELECT id FROM project_tasks WHERE id = ? AND project_id = ?')
      .bind(taskId, project.id)
      .first<{ id: string }>();
    if (!task) return jsonResponse({ error: 'Task not found.' }, 404, request, env);
    try {
      const existing = await env.DB.prepare('SELECT id FROM task_watchers WHERE task_id = ? AND user_id = ?')
        .bind(taskId, auth.user.id)
        .first<{ id: string }>();
      let watching = false;
      if (existing) {
        await env.DB.prepare('DELETE FROM task_watchers WHERE id = ?').bind(existing.id).run();
      } else {
        await env.DB.prepare(
          'INSERT INTO task_watchers (id, task_id, user_id, created_at) VALUES (?, ?, ?, ?)'
        ).bind(`tw-${crypto.randomUUID()}`, taskId, auth.user.id, new Date().toISOString()).run();
        watching = true;
      }
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM task_watchers WHERE task_id = ?')
        .bind(taskId)
        .first<{ cnt: number }>();
      return jsonResponse({ watching, count: Number(cnt?.cnt ?? 0) }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0005_phase2_collaboration.sql');
      throw err;
    }
  }

  // Phase 3: Task templates (GET/POST /task-templates)
  const taskTplMatch = /^\/api\/projects\/([^/]+)\/task-templates$/.exec(pathname);
  if (taskTplMatch && (method === 'GET' || method === 'POST')) {
    const project = await getProjectBySlug(decodeURIComponent(taskTplMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env);
    const readContext = await getProjectReadContext(project);
    if (!readContext.user) return readContext.response!;
    if (project.is_draft === 1 && !readContext.role && !readContext.isPlatformManager) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    try {
      if (method === 'GET') {
        const res = await env.DB.prepare('SELECT * FROM task_templates WHERE project_id = ? ORDER BY created_at DESC')
          .bind(project.id)
          .all<{
            id: string;
            name: string;
            category: string;
            title_prefix: string;
            default_description: string;
            default_difficulty: string;
            default_priority: string;
            default_labels_json: string;
            created_at: string;
          }>();
        const custom = res.results.map((r) => {
          let defaultLabels: string[] = [];
          try {
            defaultLabels = JSON.parse(r.default_labels_json || '[]');
          } catch {
            defaultLabels = [];
          }
          return {
            id: r.id,
            name: r.name,
            category: r.category,
            titlePrefix: r.title_prefix,
            defaultDescription: r.default_description,
            defaultDifficulty: r.default_difficulty,
            defaultPriority: r.default_priority,
            defaultLabels,
            createdAt: r.created_at,
          };
        });
        return jsonResponse({ templates: [...DEFAULT_TASK_TEMPLATES, ...custom] }, 200, request, env);
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!isMaintainer(await getMemberRole(project.id, auth.user.id, project.owner_id))) {
        return jsonResponse({ error: 'Only maintainers can save project task templates.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{
        name?: string;
        category?: string;
        titlePrefix?: string;
        defaultDescription?: string;
        defaultDifficulty?: string;
        defaultPriority?: string;
        defaultLabels?: string[];
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const name = String(body.data?.name ?? '').trim().slice(0, 100);
      const allowedCategories = new Set(['bug', 'feature', 'research', 'design', 'testing', 'documentation', 'maintenance']);
      const category = allowedCategories.has(String(body.data?.category ?? '')) ? String(body.data?.category) : '';
      if (!name || !category) {
        return jsonResponse({ error: 'Valid template name and category are required.' }, 400, request, env);
      }
      const titlePrefix = String(body.data?.titlePrefix ?? '').trim().slice(0, 40);
      const defaultDescription = String(body.data?.defaultDescription ?? '').trim().slice(0, 2000);
      const defaultDifficulty = ['beginner', 'intermediate', 'advanced'].includes(String(body.data?.defaultDifficulty ?? ''))
        ? String(body.data?.defaultDifficulty)
        : 'intermediate';
      const defaultPriority = ['low', 'medium', 'high'].includes(String(body.data?.defaultPriority ?? ''))
        ? String(body.data?.defaultPriority)
        : 'medium';
      const defaultLabels = Array.isArray(body.data?.defaultLabels)
        ? body.data!.defaultLabels.map((l) => String(l).trim()).filter(Boolean).slice(0, 10)
        : [];
      const id = `tpl-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO task_templates (id, project_id, name, category, title_prefix, default_description, default_difficulty, default_priority, default_labels_json, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, project.id, name, category, titlePrefix, defaultDescription, defaultDifficulty, defaultPriority, JSON.stringify(defaultLabels), auth.user.id, now).run();
      return jsonResponse(
        {
          template: {
            id,
            name,
            category,
            titlePrefix,
            defaultDescription,
            defaultDifficulty,
            defaultPriority,
            defaultLabels,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true }
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
      throw err;
    }
  }

  // Phase 3: Attachments metadata list (GET /attachments; binary uploads still honestly require R2)
  const attListMatch = /^\/api\/projects\/([^/]+)\/attachments$/.exec(pathname);
  if (attListMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const project = await getProjectBySlug(decodeURIComponent(attListMatch[1]));
    if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });

    const role = await getMemberRole(project.id, auth.user.id, project.owner_id);
    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    const isProjectMember = role !== null;
    const canViewProject =
      isPlatformManager || isProjectMember || (project.visibility === 'public' && project.is_draft === 0);
    if (!canViewProject) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const canViewMaintainerAttachments = isPlatformManager || isMaintainer(role);
    try {
      const res = await env.DB.prepare(
        `SELECT id, project_id, uploader_id, original_name, object_key, mime_type, size_bytes, visibility, storage_backend, created_at
         FROM project_attachments
         WHERE project_id = ?
           AND (
             (visibility = 'public' AND ? = 1)
             OR (visibility = 'project' AND ? = 1)
             OR (visibility = 'maintainer' AND ? = 1)
           )
         ORDER BY created_at DESC LIMIT 100`
      ).bind(
        project.id,
        project.visibility === 'public' && project.is_draft === 0 ? 1 : 0,
        isProjectMember || isPlatformManager ? 1 : 0,
        canViewMaintainerAttachments ? 1 : 0,
      ).all<Record<string, unknown>>();
      const attachments = res.results.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        uploaderId: row.uploader_id,
        originalName: row.original_name,
        objectKey: row.object_key,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        visibility: row.visibility,
        storageBackend: row.storage_backend,
        createdAt: row.created_at,
      }));
      return jsonResponse(
        {
          r2Configured: false,
          message: 'Cloudflare R2 storage is not yet bound in this environment. Attachment metadata and validation are prepared, but binary uploads are disabled.',
          attachments,
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingTableError(err)) return unappliedMigrationResponse(request, env, '0006_phase3_knowledge.sql');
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
  ];
  for (const entry of pendingMigrationPatterns) {
    if (entry.re.test(pathname)) {
      return unappliedMigrationResponse(request, env, entry.migration);
    }
  }

  return null;
}
