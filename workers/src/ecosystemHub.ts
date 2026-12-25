/**
 * Cloudflare Workers + D1 handler for Ecosystem Leaderboards, Achievements,
 * Reputation Ledger, Personal Overview, Explainable Recommendations, Reports,
 * and Admin Moderation / Compensating Reputation Reversals.
 * Strictly separates Professional Reputation (PR) from Draftwork Points (DP), Gaming XP, and Nysor Rank XP.
 */
import {
  PROFESSIONAL_REPUTATION_RULES,
  computeExplainableSkillMatch,
} from '../../src/lib/ecosystemPlatform.ts';
import { isMissingSchemaError, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import {
  type OptionalUserFn,
  type RequireAuthFn,
  appendReputationEntry,
  clampInt,
  isAdminOrMod,
  parseJsonStringArray,
  pendingEcosystem,
  safeDecode,
  writeEcosystemAudit,
} from './ecosystemShared.ts';
import type { Env } from './types.ts';

export async function handleEcosystemHubRoutes(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser: OptionalUserFn,
): Promise<Response | null> {
  const isHub = pathname.startsWith('/api/ecosystem/') || pathname.startsWith('/api/admin/ecosystem/');
  if (!isHub) return null;

  const url = new URL(request.url);

  try {
    // Public reputation rules & achievements catalog
    if (pathname === '/api/ecosystem/achievements' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT a.key, a.title, a.description, a.category, a.bonus_points AS bonusPoints,
                (SELECT COUNT(*) FROM ecosystem_user_achievements ua WHERE ua.achievement_key = a.key) AS earnedCount
         FROM ecosystem_achievements a
         ORDER BY a.category ASC, a.bonus_points DESC`,
      ).all<Record<string, unknown>>();
      return jsonResponse(
        {
          achievements: rows.results ?? [],
          rules: PROFESSIONAL_REPUTATION_RULES,
        },
        200,
        request,
        env,
      );
    }

    // 5 Separate professional leaderboards (never mixed with DP, Gaming XP, or Nysor Rank XP)
    if (pathname === '/api/ecosystem/leaderboards' && method === 'GET') {
      const limit = clampInt(url.searchParams.get('limit'), 20, 1, 50);
      const [solvers, creators, collaborators, guilds, squads] = await Promise.all([
        env.DB.prepare(
          `SELECT u.username, u.display_name AS displayName,
                  COALESCE(SUM(CASE WHEN r.category IN ('challenge_solver', 'reversal') THEN r.amount ELSE 0 END), 0) AS points,
                  (SELECT COUNT(*) FROM challenge_submissions cs WHERE cs.submitter_user_id = u.id AND cs.status IN ('winner', 'accepted')) AS acceptedSolutions
           FROM users u
           LEFT JOIN reputation_ledger r ON r.user_id = u.id
           WHERE u.deactivated_at IS NULL AND u.is_demo = 0
           GROUP BY u.id
           HAVING points > 0 OR acceptedSolutions > 0
           ORDER BY points DESC, acceptedSolutions DESC
           LIMIT ?`,
        ).bind(limit).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT u.username, u.display_name AS displayName,
                  COALESCE(SUM(CASE WHEN r.category = 'challenge_creator' THEN r.amount ELSE 0 END), 0) AS points,
                  (SELECT COUNT(*) FROM challenges c WHERE c.creator_user_id = u.id AND c.status != 'draft') AS challengesCreated
           FROM users u
           LEFT JOIN reputation_ledger r ON r.user_id = u.id
           WHERE u.deactivated_at IS NULL AND u.is_demo = 0
           GROUP BY u.id
           HAVING points > 0 OR challengesCreated > 0
           ORDER BY points DESC, challengesCreated DESC
           LIMIT ?`,
        ).bind(limit).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT u.username, u.display_name AS displayName,
                  COALESCE(SUM(CASE WHEN r.category = 'collaboration' THEN r.amount ELSE 0 END), 0) AS points,
                  (SELECT COUNT(*) FROM collaboration_applications ca WHERE ca.applicant_user_id = u.id AND ca.status = 'accepted') AS rolesAccepted
           FROM users u
           LEFT JOIN reputation_ledger r ON r.user_id = u.id
           WHERE u.deactivated_at IS NULL AND u.is_demo = 0
           GROUP BY u.id
           HAVING points > 0 OR rolesAccepted > 0
           ORDER BY points DESC, rolesAccepted DESC
           LIMIT ?`,
        ).bind(limit).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT g.slug, g.name,
                  (SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id AND m.status = 'active') AS memberCount,
                  COALESCE(SUM(r.amount), 0) AS points
           FROM guilds g
           LEFT JOIN reputation_ledger r ON r.guild_id = g.id
           WHERE g.visibility = 'public'
           GROUP BY g.id
           ORDER BY points DESC, memberCount DESC
           LIMIT ?`,
        ).bind(limit).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT s.slug, s.name, g.slug AS guildSlug, g.name AS guildName, s.specialization,
                  (SELECT COUNT(*) FROM squad_members sm WHERE sm.squad_id = s.id) AS memberCount,
                  COALESCE(SUM(r.amount), 0) AS points
           FROM squads s
           JOIN guilds g ON g.id = s.guild_id
           LEFT JOIN reputation_ledger r ON r.squad_id = s.id
           WHERE g.visibility = 'public'
           GROUP BY s.id
           ORDER BY points DESC, memberCount DESC
           LIMIT ?`,
        ).bind(limit).all<Record<string, unknown>>(),
      ]);

      return jsonResponse(
        {
          separatedFromGaming: true,
          rules: PROFESSIONAL_REPUTATION_RULES,
          solvers: solvers.results ?? [],
          creators: creators.results ?? [],
          collaborators: collaborators.results ?? [],
          guilds: guilds.results ?? [],
          squads: squads.results ?? [],
        },
        200,
        request,
        env,
      );
    }

    // Public professional ecosystem summary for Profile & Portfolio integration
    const userSummaryMatch = /^\/api\/ecosystem\/users\/([^/]+)\/summary$/.exec(pathname);
    if (userSummaryMatch && method === 'GET') {
      const username = safeDecode(userSummaryMatch[1]);
      const user = await env.DB.prepare(
        'SELECT id, username, display_name, deactivated_at FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1',
      )
        .bind(username)
        .first<{ id: string; username: string; display_name: string; deactivated_at: string | null }>();
      if (!user || user.deactivated_at) {
        return jsonResponse({ error: 'Developer not found.' }, 404, request, env);
      }
      const [repRows, chalStats, guildsRes, achRes, collabCount] = await Promise.all([
        env.DB.prepare(
          `SELECT category, COALESCE(SUM(amount), 0) AS total
           FROM reputation_ledger
           WHERE user_id = ?
           GROUP BY category`,
        ).bind(user.id).all<{ category: string; total: number }>(),
        env.DB.prepare(
          `SELECT
             (SELECT COUNT(*) FROM challenges WHERE creator_user_id = ? AND status != 'draft') AS createdCount,
             (SELECT COUNT(*) FROM challenge_submissions WHERE submitter_user_id = ? AND status IN ('winner', 'accepted')) AS acceptedSolutionsCount,
             (SELECT COUNT(*) FROM challenge_submissions WHERE submitter_user_id = ? AND status = 'winner') AS winsCount`,
        ).bind(user.id, user.id, user.id).first<Record<string, number>>(),
        env.DB.prepare(
          `SELECT g.slug, g.name, m.role
           FROM guild_members m
           JOIN guilds g ON g.id = m.guild_id
           WHERE m.user_id = ? AND m.status = 'active' AND g.visibility = 'public'
           ORDER BY m.joined_at ASC`,
        ).bind(user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT a.key, a.title, a.description, a.category, ua.awarded_at AS awardedAt
           FROM ecosystem_user_achievements ua
           JOIN ecosystem_achievements a ON a.key = ua.achievement_key
           WHERE ua.user_id = ?
           ORDER BY ua.awarded_at DESC`,
        ).bind(user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM collaboration_applications WHERE applicant_user_id = ? AND status = 'accepted'",
        ).bind(user.id).first<{ cnt: number }>(),
      ]);

      let totalReputation = 0;
      const byCategory: Record<string, number> = {};
      for (const row of repRows.results ?? []) {
        const val = Number(row.total ?? 0);
        byCategory[row.category] = val;
        totalReputation += val;
      }

      return jsonResponse(
        {
          username: user.username,
          reputation: {
            total: totalReputation,
            byCategory,
            separatedFromGamingAndNysor: true,
          },
          challenges: {
            createdCount: Number(chalStats?.createdCount ?? 0),
            acceptedSolutionsCount: Number(chalStats?.acceptedSolutionsCount ?? 0),
            winsCount: Number(chalStats?.winsCount ?? 0),
          },
          collaborationsAccepted: Number(collabCount?.cnt ?? 0),
          guilds: guildsRes.results ?? [],
          achievements: achRes.results ?? [],
        },
        200,
        request,
        env,
      );
    }

    // Authenticated personal ecosystem overview (for Dashboard integration)
    if (pathname === '/api/ecosystem/me/overview' && method === 'GET') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;

      const [repTotalRow, ledgerRes, mySubsRes, myChalsRes, myGuildsRes, invitesRes, collabAppsRes, achRes] = await Promise.all([
        env.DB.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM reputation_ledger WHERE user_id = ?')
          .bind(auth.user.id)
          .first<{ total: number }>(),
        env.DB.prepare(
          `SELECT id, entry_type AS entryType, category, source_type AS sourceType, source_id AS sourceId,
                  amount, reason, created_at AS createdAt
           FROM reputation_ledger
           WHERE user_id = ?
           ORDER BY created_at DESC
           LIMIT 20`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT s.id, s.title, s.revision_number AS revisionNumber, s.status, s.created_at AS createdAt,
                  c.slug AS challengeSlug, c.title AS challengeTitle
           FROM challenge_submissions s
           JOIN challenges c ON c.id = s.challenge_id
           WHERE s.submitter_user_id = ?
           ORDER BY s.created_at DESC
           LIMIT 10`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT id, slug, title, status, reward_points AS rewardPoints, submissions_count AS submissionsCount, stars_count AS starsCount
           FROM challenges
           WHERE creator_user_id = ?
           ORDER BY updated_at DESC
           LIMIT 10`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT g.id, g.slug, g.name, m.role,
                  (SELECT COUNT(*) FROM guild_members gm WHERE gm.guild_id = g.id AND gm.status = 'active') AS memberCount
           FROM guild_members m
           JOIN guilds g ON g.id = m.guild_id
           WHERE m.user_id = ? AND m.status = 'active'`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT i.id, i.role, i.message, i.expires_at AS expiresAt,
                  g.name AS guildName, g.slug AS guildSlug, u.username AS invitedByUsername
           FROM guild_invitations i
           JOIN guilds g ON g.id = i.guild_id
           JOIN users u ON u.id = i.invited_by_user_id
           WHERE i.invited_user_id = ? AND i.status = 'pending'
           ORDER BY i.created_at DESC`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT ca.id, ca.status, r.title AS roleTitle, p.slug AS projectSlug, p.name AS projectName
           FROM collaboration_applications ca
           JOIN collaboration_roles r ON r.id = ca.role_id
           JOIN projects p ON p.id = ca.project_id
           WHERE ca.applicant_user_id = ?
           ORDER BY ca.updated_at DESC
           LIMIT 10`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT a.key, a.title, a.bonus_points AS bonusPoints, ua.awarded_at AS awardedAt
           FROM ecosystem_user_achievements ua
           JOIN ecosystem_achievements a ON a.key = ua.achievement_key
           WHERE ua.user_id = ?
           ORDER BY ua.awarded_at DESC`,
        ).bind(auth.user.id).all<Record<string, unknown>>(),
      ]);

      return jsonResponse(
        {
          reputationTotal: Number(repTotalRow?.total ?? 0),
          recentLedger: ledgerRes.results ?? [],
          mySubmissions: mySubsRes.results ?? [],
          myChallenges: myChalsRes.results ?? [],
          myGuilds: myGuildsRes.results ?? [],
          pendingGuildInvitations: invitesRes.results ?? [],
          myCollabApplications: collabAppsRes.results ?? [],
          achievements: achRes.results ?? [],
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    // Explainable cross-pillar recommendations (skills + verified contributions + stars)
    if (pathname === '/api/ecosystem/recommendations' && method === 'GET') {
      const viewer = await getOptionalUser();
      const userSkills = viewer ? parseJsonStringArray(viewer.skills_json) : [];

      const [chalsRes, guildsRes, rolesRes, devsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, slug, title, category, difficulty, skills_json, reward_points, stars_count
           FROM challenges
           WHERE visibility = 'public' AND status IN ('open', 'in_progress')
           ORDER BY stars_count DESC, created_at DESC
           LIMIT 16`,
        ).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT id, slug, name, description, skills_json, specializations_json,
                  (SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = guilds.id AND m.status = 'active') AS member_count
           FROM guilds
           WHERE visibility = 'public' AND recruitment_status = 'open'
           ORDER BY member_count DESC, created_at DESC
           LIMIT 12`,
        ).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT r.id, r.title, r.collaboration_type, r.required_skills_json, r.compensation_status,
                  p.slug AS project_slug, p.name AS project_name
           FROM collaboration_roles r
           JOIN projects p ON p.id = r.project_id
           WHERE r.status = 'open' AND p.visibility = 'public'
           ORDER BY r.created_at DESC
           LIMIT 12`,
        ).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT u.username, u.display_name, u.skills_json, u.availability,
                  (SELECT COUNT(*) FROM contributions c WHERE c.user_id = u.id AND c.verification_status IN ('maintainer_approved', 'automatically_verified')) AS verified_count
           FROM users u
           JOIN talent_discovery_opt_in td ON td.user_id = u.id AND td.discoverable = 1
           WHERE u.deactivated_at IS NULL AND u.is_demo = 0
           LIMIT 16`,
        ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] })),
      ]);

      const challenges = (chalsRes.results ?? [])
        .map((c) => {
          const match = computeExplainableSkillMatch(userSkills, parseJsonStringArray(c.skills_json), {
            starsCount: Number(c.stars_count ?? 0),
            rewardPoints: Number(c.reward_points ?? 0),
          });
          return {
            slug: String(c.slug),
            title: String(c.title),
            category: String(c.category),
            difficulty: String(c.difficulty),
            rewardPoints: Number(c.reward_points ?? 0),
            ...match,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      const guilds = (guildsRes.results ?? [])
        .map((g) => {
          const combined = [...parseJsonStringArray(g.skills_json), ...parseJsonStringArray(g.specializations_json)];
          const match = computeExplainableSkillMatch(userSkills, combined);
          return {
            slug: String(g.slug),
            name: String(g.name),
            description: String(g.description ?? '').slice(0, 140),
            memberCount: Number(g.member_count ?? 0),
            ...match,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      const roles = (rolesRes.results ?? [])
        .map((r) => {
          const match = computeExplainableSkillMatch(userSkills, parseJsonStringArray(r.required_skills_json));
          return {
            id: String(r.id),
            title: String(r.title),
            projectSlug: String(r.project_slug),
            projectName: String(r.project_name),
            collaborationType: String(r.collaboration_type),
            compensationStatus: String(r.compensation_status),
            ...match,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      const developers = (devsRes.results ?? [])
        .filter((d) => !viewer || d.username !== viewer.username)
        .map((d) => {
          const skills = safeJsonParse<string[]>(String(d.skills_json ?? '[]'), []);
          const match = computeExplainableSkillMatch(userSkills, skills, {
            availability: String(d.availability ?? ''),
            verifiedCount: Number(d.verified_count ?? 0),
          });
          return {
            username: String(d.username),
            displayName: String(d.display_name),
            availability: String(d.availability ?? 'open'),
            skills: skills.slice(0, 6),
            verifiedContributions: Number(d.verified_count ?? 0),
            ...match,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      return jsonResponse({ challenges, guilds, roles, developers }, 200, request, env, { noStore: Boolean(viewer) });
    }

    // Submit abuse/dispute report for challenges, submissions, rewards, guilds, opportunities, collab roles
    if (pathname === '/api/ecosystem/reports' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const body = await readJsonBody<{ targetType?: string; targetId?: string; reason?: string; details?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const targetType = String(body.data?.targetType ?? '');
      if (!['challenge', 'submission', 'reward', 'guild', 'opportunity', 'collab_role'].includes(targetType)) {
        return jsonResponse({ error: 'Invalid report target type.' }, 400, request, env, { noStore: true });
      }
      const targetId = String(body.data?.targetId ?? '').trim();
      const reason = String(body.data?.reason ?? '').trim();
      if (!targetId || reason.length < 8) {
        return jsonResponse({ error: 'Provide a target ID and a clear reason (at least 8 characters).' }, 400, request, env, { noStore: true });
      }
      const id = `erpt-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO ecosystem_reports (id, reporter_user_id, target_type, target_id, reason, details, status, resolution_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`,
      )
        .bind(id, auth.user.id, targetType, targetId, reason.slice(0, 280), String(body.data?.details ?? '').trim().slice(0, 2000), now, now)
        .run();
      await writeEcosystemAudit(env.DB, auth.user.id, 'ecosystem.report_created', targetType, targetId, { reportId: id });
      return jsonResponse({ report: { id, targetType, targetId, status: 'open', createdAt: now } }, 201, request, env, { noStore: true });
    }

    // =======================================================================
    // ADMIN ECOSYSTEM MODERATION & COMPENSATING REPUTATION REVERSALS
    // =======================================================================
    if (pathname === '/api/admin/ecosystem/reports' && method === 'GET') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
      }
      const status = (url.searchParams.get('status') ?? '').trim();
      const where = ['open', 'reviewing', 'resolved', 'dismissed'].includes(status) ? 'WHERE r.status = ?' : '';
      const params = where ? [status] : [];
      const rows = await env.DB.prepare(
        `SELECT r.id, r.target_type AS targetType, r.target_id AS targetId, r.reason, r.details,
                r.status, r.resolution_note AS resolutionNote, r.created_at AS createdAt,
                u.username AS reporterUsername
         FROM ecosystem_reports r
         JOIN users u ON u.id = r.reporter_user_id
         ${where}
         ORDER BY r.created_at DESC
         LIMIT 100`,
      ).bind(...params).all<Record<string, unknown>>();
      return jsonResponse({ reports: rows.results ?? [] }, 200, request, env, { noStore: true });
    }

    const adminReportMatch = /^\/api\/admin\/ecosystem\/reports\/([^/]+)$/.exec(pathname);
    if (adminReportMatch && method === 'PATCH') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (!isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
      }
      const reportId = safeDecode(adminReportMatch[1]);
      const body = await readJsonBody<{ status?: string; resolutionNote?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const nextStatus = String(body.data?.status ?? '');
      if (!['reviewing', 'resolved', 'dismissed'].includes(nextStatus)) {
        return jsonResponse({ error: 'Status must be reviewing, resolved, or dismissed.' }, 400, request, env, { noStore: true });
      }
      const res = await env.DB.prepare(
        'UPDATE ecosystem_reports SET status = ?, resolution_note = ?, resolved_by_user_id = ?, updated_at = ? WHERE id = ?',
      )
        .bind(nextStatus, String(body.data?.resolutionNote ?? '').trim().slice(0, 1000), auth.user.id, new Date().toISOString(), reportId)
        .run();
      if (!Number(res.meta?.changes ?? 0)) {
        return jsonResponse({ error: 'Ecosystem report not found.' }, 404, request, env, { noStore: true });
      }
      await writeEcosystemAudit(env.DB, auth.user.id, `admin.eco_report_${nextStatus}`, 'ecosystem_report', reportId);
      return jsonResponse({ ok: true, id: reportId, status: nextStatus }, 200, request, env, { noStore: true });
    }

    // Recent reputation ledger entries for admin review
    if (pathname === '/api/admin/ecosystem/reputation-ledger' && method === 'GET') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (auth.user.platform_role !== 'admin') {
        return jsonResponse({ error: 'Only platform administrators can inspect the full reputation ledger.' }, 403, request, env, { noStore: true });
      }
      const rows = await env.DB.prepare(
        `SELECT r.id, r.user_id AS userId, u.username, r.entry_type AS entryType, r.category,
                r.source_type AS sourceType, r.source_id AS sourceId, r.amount, r.reason,
                r.reverses_entry_id AS reversesEntryId, r.created_at AS createdAt
         FROM reputation_ledger r
         JOIN users u ON u.id = r.user_id
         ORDER BY r.created_at DESC
         LIMIT 100`,
      ).all<Record<string, unknown>>();
      return jsonResponse({ entries: rows.results ?? [] }, 200, request, env, { noStore: true });
    }

    // Audited compensating reversal (NEVER deletes or mutates ledger entries!)
    const reverseMatch = /^\/api\/admin\/ecosystem\/reputation\/([^/]+)\/reverse$/.exec(pathname);
    if (reverseMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      if (auth.user.platform_role !== 'admin') {
        return jsonResponse({ error: 'Only platform administrators can reverse reputation awards.' }, 403, request, env, { noStore: true });
      }
      const entryId = safeDecode(reverseMatch[1]);
      const original = await env.DB.prepare('SELECT * FROM reputation_ledger WHERE id = ? LIMIT 1')
        .bind(entryId)
        .first<Record<string, unknown>>();
      if (!original) return jsonResponse({ error: 'Reputation ledger entry not found.' }, 404, request, env, { noStore: true });
      if (original.entry_type === 'reversal') {
        return jsonResponse({ error: 'A reversal entry cannot itself be reversed.' }, 400, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ reason?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const reason = String(body.data?.reason ?? '').trim();
      if (reason.length < 8) {
        return jsonResponse({ error: 'Provide a clear reversal reason (at least 8 characters).' }, 400, request, env, { noStore: true });
      }
      const reversal = await appendReputationEntry(env.DB, {
        userId: String(original.user_id),
        guildId: original.guild_id ? String(original.guild_id) : null,
        squadId: original.squad_id ? String(original.squad_id) : null,
        entryType: 'reversal',
        category: 'reversal',
        sourceType: 'reputation_reversal',
        sourceId: entryId,
        amount: -Number(original.amount),
        reason: `Reversal of ${entryId}: ${reason}`,
        idempotencyKey: `reversal:${entryId}`,
        reversesEntryId: entryId,
        createdByUserId: auth.user.id,
      });
      if (!reversal.inserted) {
        return jsonResponse({ error: 'This ledger entry has already been reversed.' }, 409, request, env, { noStore: true });
      }
      if (original.source_type === 'challenge_award') {
        await env.DB.prepare("UPDATE challenge_awards SET status = 'reversed' WHERE id = ?")
          .bind(String(original.source_id))
          .run();
      }
      await writeEcosystemAudit(env.DB, auth.user.id, 'admin.reputation_reversed', 'reputation_ledger', entryId, {
        reversalId: reversal.id,
        amount: -Number(original.amount),
        reason,
      });
      return jsonResponse({ ok: true, reversalId: reversal.id, reversedEntryId: entryId, amount: -Number(original.amount) }, 201, request, env, { noStore: true });
    }

    return null;
  } catch (err) {
    if (isMissingSchemaError(err)) return pendingEcosystem(request, env);
    throw err;
  }
}
