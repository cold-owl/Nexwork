import {
  GAMING_SEPARATION_INVARIANTS,
  MISSION_DIFFICULTY_META,
  MISSION_TRACK_META,
  canReviewMissionSubmission,
  computePlayerProgression,
  evaluateGamingAchievements,
  type GamingPointEntry,
  type MissionDifficulty,
  type MissionTrack,
  type SubmissionStatus,
} from '../../src/lib/ecoGaming.ts';
import { isSafeHttpUrl } from '../../src/lib/validation.ts';
import { isMissingSchemaError, isUniqueConstraintError, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

interface MissionRow {
  id: string;
  slug: string;
  title: string;
  track: MissionTrack;
  difficulty: MissionDifficulty;
  summary: string;
  description: string;
  deliverables_json: string;
  points_reward: number;
  season_id: string;
  is_team_mission: number;
  max_team_size: number;
  external_repo_url: string | null;
  external_issue_ref: string | null;
  nysor_component: string | null;
  status: 'open' | 'closed';
  is_sample: number;
  created_by_user_id: string;
  created_at: string;
}

interface GamingLedgerRow {
  id: string;
  user_id: string;
  delta: number;
  track: MissionTrack;
  season_id: string;
  mission_id: string;
  submission_id: string;
  reason: string;
  idempotency_key: string;
  created_at: string;
}

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration 0014 (Draftwork Gaming), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: '0014_v7_draftwork_gaming.sql',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

function mapLedgerRow(r: GamingLedgerRow): GamingPointEntry {
  return {
    id: r.id,
    userId: r.user_id,
    delta: Number(r.delta),
    track: r.track,
    seasonId: r.season_id,
    missionId: r.mission_id,
    submissionId: r.submission_id,
    reason: r.reason,
    idempotencyKey: r.idempotency_key,
    createdAt: r.created_at,
  };
}

function mapMissionRow(r: MissionRow) {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    track: r.track,
    difficulty: r.difficulty,
    summary: r.summary,
    description: r.description,
    deliverables: safeJsonParse<string[]>(r.deliverables_json, []),
    pointsReward: Number(r.points_reward),
    seasonId: r.season_id,
    isTeamMission: Boolean(r.is_team_mission),
    maxTeamSize: Number(r.max_team_size),
    externalRepoUrl: r.external_repo_url,
    externalIssueRef: r.external_issue_ref,
    nysorComponent: r.nysor_component,
    status: r.status,
    isSample: Boolean(r.is_sample),
    createdAt: r.created_at,
  };
}

/**
 * Cloudflare Worker handler for Draftwork Gaming (/api/gaming/*).
 * - Serves pure metadata directly.
 * - Enforces 401/403 authentication and role checks FIRST.
 * - Executes real parameterized D1 SQL when migration 0014 is applied.
 * - Gracefully returns honest 501 migration_pending on unmigrated production D1 baselines.
 */
export async function handleV7GamingWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/gaming')) return null;

  // Pure contract metadata (no DB or migration required)
  if (pathname === '/api/gaming/meta' && method === 'GET') {
    return jsonResponse(
      {
        tracks: MISSION_TRACK_META,
        difficulties: MISSION_DIFFICULTY_META,
        invariants: GAMING_SEPARATION_INVARIANTS,
        separationNote:
          'Gaming Points (GP) track mission progression, levels, and contextual leaderboards only. GP is never redeemable as cash, never converts to Draftwork Credits, cannot be purchased, and never modifies Professional Reputation or platform-wide Achievements.',
        nysorNote:
          'Nysor missions link externally to cold-owl/project-nysor. Draftwork Gaming does not execute Nysor runtimes or perform live GitHub sync in this environment.',
      },
      200,
      request,
      env,
    );
  }

  // Review endpoint: verify 401 then 403 before DB
  const reviewMatch = pathname.match(/^\/api\/gaming\/submissions\/([^/]+)\/review$/);
  if (reviewMatch && method === 'POST') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (user.platform_role !== 'moderator' && user.platform_role !== 'admin') {
      return jsonResponse(
        { error: 'Only moderators or administrators can verify mission submissions and award Gaming Points.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Gaming mission review');
    try {
      const submissionId = decodeURIComponent(reviewMatch[1]);
      const sub = await env.DB.prepare(
        `SELECT s.id, s.mission_id, s.user_id, s.status, m.track, m.season_id, m.points_reward, m.title
         FROM gaming_submissions s
         JOIN gaming_missions m ON m.id = s.mission_id
         WHERE s.id = ?`,
      )
        .bind(submissionId)
        .first<{
          id: string;
          mission_id: string;
          user_id: string;
          status: SubmissionStatus;
          track: MissionTrack;
          season_id: string;
          points_reward: number;
          title: string;
        }>();
      if (!sub) return jsonResponse({ error: 'Submission not found.' }, 404, request, env);
      const check = canReviewMissionSubmission({
        reviewerUserId: user.id,
        submitterUserId: sub.user_id,
        reviewerRole: user.platform_role === 'admin' ? 'admin' : user.platform_role === 'moderator' ? 'moderator' : 'user',
        currentStatus: sub.status,
      });
      if (!check.ok) {
        return jsonResponse({ error: check.reason }, sub.status === 'accepted' ? 409 : 403, request, env);
      }
      const body = await readJsonBody<{ decision?: SubmissionStatus; note?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const decision = body.data.decision;
      if (decision !== 'accepted' && decision !== 'changes_requested' && decision !== 'rejected') {
        return jsonResponse({ error: 'Decision must be accepted, changes_requested, or rejected.' }, 400, request, env);
      }
      const note = String(body.data.note ?? '').trim().slice(0, 500);
      const now = new Date().toISOString();
      if (decision === 'accepted') {
        const key = `gaming-accept:${sub.id}`;
        await env.DB.batch([
          env.DB.prepare(
            `UPDATE gaming_submissions SET status = 'accepted', reviewer_user_id = ?, review_note = ?, reviewed_at = ? WHERE id = ?`,
          ).bind(user.id, note, now, sub.id),
          env.DB.prepare(
            `INSERT INTO gaming_points_ledger (id, user_id, delta, track, season_id, mission_id, submission_id, reason, idempotency_key, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(`gpl-${crypto.randomUUID()}`, sub.user_id, Number(sub.points_reward), sub.track, sub.season_id, sub.mission_id, sub.id, `Accepted mission: ${sub.title}`, key, now),
        ]);
      } else {
        await env.DB.prepare(
          `UPDATE gaming_submissions SET status = ?, reviewer_user_id = ?, review_note = ?, reviewed_at = ? WHERE id = ?`,
        )
          .bind(decision, user.id, note, now, sub.id)
          .run();
      }
      return jsonResponse({ status: decision, awardedPoints: decision === 'accepted' ? Number(sub.points_reward) : 0 }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Gaming mission review');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'Gaming Points for this submission were already awarded.' }, 409, request, env);
      throw err;
    }
  }

  // Protected reads & mutations: verify 401 before DB
  if (pathname === '/api/gaming/me' || method !== 'GET') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Gaming');
    try {
      if (pathname === '/api/gaming/me' && method === 'GET') {
        const [ledgerRes, subsRes, teamCountRow] = await Promise.all([
          env.DB.prepare(`SELECT * FROM gaming_points_ledger WHERE user_id = ? ORDER BY created_at DESC`).bind(user.id).all<GamingLedgerRow>(),
          env.DB.prepare(
            `SELECT s.*, m.slug AS mission_slug, m.title AS mission_title, m.track AS mission_track, m.points_reward
             FROM gaming_submissions s JOIN gaming_missions m ON m.id = s.mission_id
             WHERE s.user_id = ? ORDER BY s.created_at DESC`,
          ).bind(user.id).all<{
            id: string;
            mission_id: string;
            mission_slug: string;
            mission_title: string;
            mission_track: MissionTrack;
            points_reward: number;
            summary: string;
            evidence_url: string;
            status: SubmissionStatus;
            review_note: string;
            created_at: string;
          }>(),
          env.DB.prepare(`SELECT COUNT(*) AS cnt FROM gaming_mission_team_members WHERE user_id = ?`).bind(user.id).first<{ cnt: number }>(),
        ]);
        const ledger = (ledgerRes.results ?? []).map(mapLedgerRow);
        const progression = computePlayerProgression(ledger);
        const subs = subsRes.results ?? [];
        const acceptedSubmissions = subs.filter((s) => s.status === 'accepted').length;
        const acceptedNysorSubmissions = subs.filter((s) => s.status === 'accepted' && s.mission_track === 'nysor').length;
        const achievements = evaluateGamingAchievements({
          acceptedSubmissions,
          acceptedNysorSubmissions,
          teamMissionsJoined: Number(teamCountRow?.cnt ?? 0),
          totalPoints: progression.totalPoints,
          level: progression.level,
        });
        return jsonResponse(
          {
            progression,
            achievements,
            submissions: subs.map((s) => ({
              id: s.id,
              missionId: s.mission_id,
              missionSlug: s.mission_slug,
              missionTitle: s.mission_title,
              track: s.mission_track,
              pointsReward: Number(s.points_reward),
              summary: s.summary,
              evidenceUrl: s.evidence_url,
              status: s.status,
              reviewNote: s.review_note,
              createdAt: s.created_at,
            })),
            ledger,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const submitMatch = pathname.match(/^\/api\/gaming\/missions\/([^/]+)\/submit$/);
      if (submitMatch && method === 'POST') {
        const slug = decodeURIComponent(submitMatch[1]).toLowerCase();
        const mission = await env.DB.prepare(`SELECT * FROM gaming_missions WHERE slug = ?`).bind(slug).first<MissionRow>();
        if (!mission) return jsonResponse({ error: 'Mission not found.' }, 404, request, env);
        if (mission.status !== 'open') return jsonResponse({ error: 'This mission is closed.' }, 409, request, env);
        const body = await readJsonBody<{ summary?: string; evidenceUrl?: string; teamId?: string | null }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const summary = String(body.data.summary ?? '').trim();
        const evidenceUrl = String(body.data.evidenceUrl ?? '').trim();
        if (summary.length < 15) return jsonResponse({ error: 'Provide a factual summary of at least 15 characters.' }, 400, request, env);
        if (!isSafeHttpUrl(evidenceUrl)) return jsonResponse({ error: 'Provide a valid http(s) evidence URL.' }, 400, request, env);
        const id = `gsub-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO gaming_submissions (id, mission_id, user_id, team_id, summary, evidence_url, status, review_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'submitted', '', ?)`,
        )
          .bind(id, mission.id, user.id, body.data.teamId ?? null, summary.slice(0, 1500), evidenceUrl, now)
          .run();
        return jsonResponse({ submission: { id, missionSlug: mission.slug, status: 'submitted', createdAt: now } }, 201, request, env, { noStore: true });
      }

      return migrationPendingResponse(request, env, 'Draftwork Gaming');
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Gaming');
      throw err;
    }
  }

  // Public reads (missions, leaderboards)
  if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Gaming');
  try {
    const url = new URL(request.url);
    if (pathname === '/api/gaming/missions' && method === 'GET') {
      const track = (url.searchParams.get('track') ?? 'all').trim();
      const difficulty = (url.searchParams.get('difficulty') ?? 'all').trim();
      const clauses: string[] = ['1 = 1'];
      const binds: unknown[] = [];
      if (track !== 'all') {
        clauses.push('track = ?');
        binds.push(track);
      }
      if (difficulty !== 'all') {
        clauses.push('difficulty = ?');
        binds.push(difficulty);
      }
      const rows = await env.DB.prepare(
        `SELECT * FROM gaming_missions WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 80`,
      )
        .bind(...binds)
        .all<MissionRow>();
      return jsonResponse({ missions: (rows.results ?? []).map(mapMissionRow) }, 200, request, env);
    }

    if (pathname === '/api/gaming/leaderboards' && method === 'GET') {
      const scope = (url.searchParams.get('scope') ?? 'season').trim();
      const track = (url.searchParams.get('track') ?? '').trim();
      const clauses: string[] = ['1 = 1'];
      const binds: unknown[] = [];
      if (scope === 'season') {
        clauses.push('g.season_id = ?');
        binds.push(GAMING_SEPARATION_INVARIANTS.currentSeasonId);
      } else if (scope === 'track' && track) {
        clauses.push('g.track = ?');
        binds.push(track);
      }
      const rows = await env.DB.prepare(
        `SELECT u.id AS user_id, u.username, u.display_name,
                SUM(g.delta) AS points,
                COUNT(DISTINCT g.submission_id) AS completed_missions
         FROM gaming_points_ledger g
         JOIN users u ON u.id = g.user_id
         WHERE ${clauses.join(' AND ')}
         GROUP BY u.id, u.username, u.display_name
         ORDER BY points DESC
         LIMIT 50`,
      )
        .bind(...binds)
        .all<{ user_id: string; username: string; display_name: string; points: number; completed_missions: number }>();
      return jsonResponse(
        {
          scope,
          track: track || null,
          seasonId: GAMING_SEPARATION_INVARIANTS.currentSeasonId,
          entries: (rows.results ?? []).map((r, i) => ({
            rank: i + 1,
            username: r.username,
            displayName: r.display_name,
            points: Number(r.points),
            completedMissions: Number(r.completed_missions),
          })),
        },
        200,
        request,
        env,
      );
    }

    return migrationPendingResponse(request, env, 'Draftwork Gaming');
  } catch (err) {
    if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Gaming');
    throw err;
  }
}
