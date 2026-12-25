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
import { computeGamingMissionDp } from '../../src/lib/unifiedEconomy.ts';
import {
  buildInsertRewardEventStatement,
  prepareRewardEvent,
  processRewardEventById,
  type PreparedRewardEvent,
  type RewardEventOutcome,
} from './dpService.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function getOptionalUser(env: Env, requireAuth: RequireAuthFn) {
  return async (): Promise<UserRow | null> => {
    if (!env.DB) return null;
    try {
      const auth = await requireAuth();
      return auth.user ?? null;
    } catch {
      return null;
    }
  };
}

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

interface DerivedGamingSubmissionRow {
  submission_id: string;
  user_id: string;
  mission_id: string;
  title: string;
  track: MissionTrack;
  season_id: string;
  points_reward: number;
  reviewed_at: string | null;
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

function mapDerivedEntry(r: DerivedGamingSubmissionRow): GamingPointEntry {
  return {
    id: `xp-${r.submission_id}-${r.user_id}`,
    userId: r.user_id,
    delta: Number(r.points_reward),
    track: r.track,
    seasonId: r.season_id,
    missionId: r.mission_id,
    submissionId: r.submission_id,
    reason: `Accepted mission: ${r.title}`,
    idempotencyKey: `mission:${r.submission_id}:${r.user_id}`,
    createdAt: r.reviewed_at || r.created_at,
  };
}

/**
 * Derive non-currency Gaming XP progression entries for a single user from
 * accepted solo and team mission submissions.
 */
async function listDerivedGamingXpForUser(env: Env, userId: string): Promise<GamingPointEntry[]> {
  const res = await env.DB.prepare(
    `SELECT DISTINCT s.id AS submission_id, ? AS user_id, s.mission_id, m.title, m.track,
            m.season_id, m.points_reward, s.reviewed_at, s.created_at
     FROM gaming_submissions s
     JOIN gaming_missions m ON m.id = s.mission_id
     LEFT JOIN gaming_mission_team_members tm ON tm.team_id = s.team_id
     WHERE s.status = 'accepted'
       AND (
         (s.team_id IS NULL AND s.user_id = ?)
         OR (s.team_id IS NOT NULL AND tm.user_id = ?)
         OR (s.team_id IS NOT NULL AND s.user_id = ?)
       )
     ORDER BY COALESCE(s.reviewed_at, s.created_at) DESC, s.id DESC`,
  )
    .bind(userId, userId, userId, userId)
    .all<DerivedGamingSubmissionRow>();
  return (res.results ?? []).map(mapDerivedEntry);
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
  getOptionalUserFn?: () => Promise<UserRow | null>,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/gaming')) return null;
  const resolveOptionalViewer = getOptionalUserFn ?? getOptionalUser(env, requireAuth);

  // Pure contract metadata (no DB or migration required)
  if (pathname === '/api/gaming/meta' && method === 'GET') {
    return jsonResponse(
      {
        tracks: MISSION_TRACK_META,
        difficulties: MISSION_DIFFICULTY_META,
        invariants: GAMING_SEPARATION_INVARIANTS,
        separationNote:
          'Gaming XP tracks mission progression, levels, and contextual leaderboards only. Spendable rewards are issued exclusively as Draftwork Points (DP) via the centralized DP service. Gaming XP is never redeemable as cash, cannot be purchased, and never modifies Professional Reputation or platform-wide Achievements.',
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
        { error: 'Only moderators or administrators can verify mission submissions and award progression XP.' },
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
        `SELECT s.id, s.mission_id, s.user_id, s.team_id, s.summary, s.evidence_url, s.status, s.created_at,
                m.track, m.difficulty, m.season_id, m.points_reward, m.title,
                u.username, u.display_name, t.name AS team_name
         FROM gaming_submissions s
         JOIN gaming_missions m ON m.id = s.mission_id
         JOIN users u ON u.id = s.user_id
         LEFT JOIN gaming_mission_teams t ON t.id = s.team_id
         WHERE s.id = ?`,
      )
        .bind(submissionId)
        .first<{
          id: string;
          mission_id: string;
          user_id: string;
          team_id: string | null;
          summary: string;
          evidence_url: string;
          status: SubmissionStatus;
          created_at: string;
          track: MissionTrack;
          difficulty: string;
          season_id: string;
          points_reward: number;
          title: string;
          username: string;
          display_name: string;
          team_name: string | null;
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
      const body = await readJsonBody<{ decision?: SubmissionStatus; reviewNote?: string; note?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const decision = body.data.decision;
      if (decision !== 'accepted' && decision !== 'changes_requested' && decision !== 'rejected') {
        return jsonResponse({ error: 'Decision must be accepted, changes_requested, or rejected.' }, 400, request, env);
      }
      const note = String(body.data.reviewNote ?? body.data.note ?? '').trim().slice(0, 600);
      const now = new Date().toISOString();
      const reward = Number(sub.points_reward);
      let awardedUserIds: string[] = [];
      let pointsAwardedTotal = 0;
      let acceptanceActionId: string | null = null;
      const rewardEvents: Array<{ eventId: string; userId: string; status: RewardEventOutcome['status'] }> = [];
      if (decision === 'accepted') {
        let recipients: string[] = [sub.user_id];
        let isTeamAward = false;
        if (sub.team_id) {
          const teamMembersRes = await env.DB.prepare(
            `SELECT user_id FROM gaming_mission_team_members WHERE team_id = ?`,
          )
            .bind(sub.team_id)
            .all<{ user_id: string }>();
          const memberIds = (teamMembersRes.results ?? []).map((m) => m.user_id).filter(Boolean);
          if (memberIds.length > 0) {
            recipients = Array.from(new Set(memberIds));
            isTeamAward = true;
          }
        }
        acceptanceActionId = `gacc-${crypto.randomUUID()}`;
        const dpAmount = computeGamingMissionDp(String(sub.difficulty));
        const preparedEvents: PreparedRewardEvent[] = [];
        for (const recipientId of recipients) {
          const prep = await prepareRewardEvent(env.DB, {
            userId: recipientId,
            policyKey: 'gaming_mission',
            requestedAmount: dpAmount,
            sourceSystem: 'gaming',
            sourceEventId: sub.id,
            idempotencyKey: `dp-gaming:${sub.id}:${recipientId}`,
            description: `Accepted gaming mission: ${sub.title}`,
            metadata: { missionId: sub.mission_id, track: sub.track, progressionXp: reward, isTeamAward },
            actorUserId: user.id,
            actorService: 'gaming_mission_review',
            acceptanceActionId,
          });
          if (!prep.ok) {
            return jsonResponse({ error: prep.error, code: prep.code }, prep.status, request, env, { noStore: true });
          }
          preparedEvents.push(prep.event);
        }

        // Single atomic D1 batch: transition submission to 'accepted' with unique
        // acceptance_action_id AND insert every dp_reward_events outbox row conditional
        // on that exact acceptance_action_id. Any DB error rolls back the entire batch.
        const guard = {
          sql: `EXISTS (SELECT 1 FROM gaming_submissions WHERE id = ? AND acceptance_action_id = ?)`,
          params: [sub.id, acceptanceActionId],
        };
        const batchResults = await env.DB.batch([
          env.DB.prepare(
            `UPDATE gaming_submissions
             SET status = 'accepted', reviewer_user_id = ?, review_note = ?, reviewed_at = ?, acceptance_action_id = ?
             WHERE id = ? AND status != 'accepted'`,
          ).bind(user.id, note, now, acceptanceActionId, sub.id),
          ...preparedEvents.map((evt) => buildInsertRewardEventStatement(env.DB, evt, { guard })),
        ]);
        if (Number(batchResults[0]?.meta?.changes ?? 0) === 0) {
          return jsonResponse(
            { error: 'This mission submission has already been accepted.' },
            409,
            request,
            env,
            { noStore: true },
          );
        }
        awardedUserIds = recipients;
        pointsAwardedTotal = reward * recipients.length;

        // Post-commit outbox processing: submission acceptance and pending DP reward
        // events are already durably committed atomically.
        for (const evt of preparedEvents) {
          try {
            const outcome = await processRewardEventById(env.DB, evt.eventId, evt.awardInput);
            rewardEvents.push({ eventId: evt.eventId, userId: evt.userId, status: outcome.status });
          } catch {
            rewardEvents.push({ eventId: evt.eventId, userId: evt.userId, status: 'pending' });
          }
        }
      } else {
        const updateRes = await env.DB.prepare(
          `UPDATE gaming_submissions
           SET status = ?, reviewer_user_id = ?, review_note = ?, reviewed_at = ?
           WHERE id = ? AND status != 'accepted'`,
        )
          .bind(decision, user.id, note, now, sub.id)
          .run();
        if (Number(updateRes.meta?.changes ?? 0) === 0) {
          return jsonResponse(
            { error: 'This mission submission has already been accepted and cannot be overwritten.' },
            409,
            request,
            env,
            { noStore: true },
          );
        }
      }
      return jsonResponse(
        {
          status: decision,
          acceptanceActionId,
          awardedPoints: pointsAwardedTotal,
          pointsAwardedPerMember: decision === 'accepted' ? reward : 0,
          pointsAwardedTotal,
          awardedUserIds,
          rewardEvents,
          submission: {
            id: sub.id,
            missionId: sub.mission_id,
            userId: sub.user_id,
            username: sub.username,
            displayName: sub.display_name,
            teamId: sub.team_id,
            teamName: sub.team_name,
            summary: sub.summary,
            evidenceUrl: sub.evidence_url,
            status: decision,
            reviewerUsername: user.username,
            reviewNote: note,
            reviewedAt: now,
            createdAt: sub.created_at,
            isSample: false,
          },
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Gaming mission review');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'Progression reward for this submission was already recorded.' }, 409, request, env);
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
        const [ledger, subsRes, myTeamsRes] = await Promise.all([
          listDerivedGamingXpForUser(env, user.id),
          env.DB.prepare(
            `SELECT s.*, m.slug AS mission_slug, m.title AS mission_title, m.track AS mission_track, m.points_reward,
                    t.name AS team_name, r.username AS reviewer_username
             FROM gaming_submissions s
             JOIN gaming_missions m ON m.id = s.mission_id
             LEFT JOIN gaming_mission_teams t ON t.id = s.team_id
             LEFT JOIN users r ON r.id = s.reviewer_user_id
             WHERE s.user_id = ? ORDER BY s.created_at DESC`,
          ).bind(user.id).all<{
            id: string;
            mission_id: string;
            mission_slug: string;
            mission_title: string;
            mission_track: MissionTrack;
            points_reward: number;
            team_id: string | null;
            team_name: string | null;
            summary: string;
            evidence_url: string;
            status: SubmissionStatus;
            reviewer_username: string | null;
            review_note: string;
            reviewed_at: string | null;
            created_at: string;
          }>(),
          env.DB.prepare(
            `SELECT t.id, t.mission_id, t.name, t.goal_note, t.created_by_user_id, t.created_at,
                    m.slug AS mission_slug, m.title AS mission_title
             FROM gaming_mission_teams t
             JOIN gaming_mission_team_members tm ON tm.team_id = t.id
             JOIN gaming_missions m ON m.id = t.mission_id
             WHERE tm.user_id = ?
             ORDER BY t.created_at DESC`,
          ).bind(user.id).all<{
            id: string;
            mission_id: string;
            name: string;
            goal_note: string;
            created_by_user_id: string;
            created_at: string;
            mission_slug: string;
            mission_title: string;
          }>(),
        ]);
        const myTeamRows = myTeamsRes.results ?? [];
        const membersByTeam = new Map<string, Array<{ userId: string; username: string; displayName: string; responsibility: string; joinedAt: string }>>();
        if (myTeamRows.length > 0) {
          const placeholders = myTeamRows.map(() => '?').join(', ');
          const membersRes = await env.DB.prepare(
            `SELECT m.team_id, m.user_id, m.responsibility, m.joined_at, u.username, u.display_name
             FROM gaming_mission_team_members m
             JOIN users u ON u.id = m.user_id
             WHERE m.team_id IN (${placeholders})
             ORDER BY m.joined_at ASC`,
          )
            .bind(...myTeamRows.map((t) => t.id))
            .all<{ team_id: string; user_id: string; responsibility: string; joined_at: string; username: string; display_name: string }>();
          for (const m of membersRes.results ?? []) {
            const list = membersByTeam.get(m.team_id) ?? [];
            list.push({
              userId: m.user_id,
              username: m.username,
              displayName: m.display_name,
              responsibility: m.responsibility,
              joinedAt: m.joined_at,
            });
            membersByTeam.set(m.team_id, list);
          }
        }
        const progression = computePlayerProgression(ledger);
        const subs = subsRes.results ?? [];
        const acceptedSubmissions = subs.filter((s) => s.status === 'accepted').length;
        const acceptedNysorSubmissions = subs.filter((s) => s.status === 'accepted' && s.mission_track === 'nysor').length;
        const achievements = evaluateGamingAchievements({
          acceptedSubmissions,
          acceptedNysorSubmissions,
          teamMissionsJoined: myTeamRows.length,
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
              missionTrack: s.mission_track,
              track: s.mission_track,
              userId: user.id,
              username: user.username,
              displayName: user.display_name,
              teamId: s.team_id,
              teamName: s.team_name,
              pointsReward: Number(s.points_reward),
              summary: s.summary,
              evidenceUrl: s.evidence_url,
              status: s.status,
              reviewerUsername: s.reviewer_username,
              reviewNote: s.review_note,
              reviewedAt: s.reviewed_at,
              createdAt: s.created_at,
              isSample: false,
            })),
            teams: myTeamRows.map((t) => ({
              id: t.id,
              missionId: t.mission_id,
              missionSlug: t.mission_slug,
              missionTitle: t.mission_title,
              name: t.name,
              goalNote: t.goal_note,
              createdByUserId: t.created_by_user_id,
              members: membersByTeam.get(t.id) ?? [],
              createdAt: t.created_at,
            })),
            ledger,
            invariants: GAMING_SEPARATION_INVARIANTS,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const createTeamMatch = pathname.match(/^\/api\/gaming\/missions\/([^/]+)\/teams$/);
      if (createTeamMatch && method === 'POST') {
        const slug = decodeURIComponent(createTeamMatch[1]).toLowerCase();
        const mission = await env.DB.prepare(`SELECT * FROM gaming_missions WHERE slug = ?`).bind(slug).first<MissionRow>();
        if (!mission) return jsonResponse({ error: 'Mission not found.' }, 404, request, env);
        if (!mission.is_team_mission) {
          return jsonResponse({ error: 'This is a solo mission and does not use teams.' }, 400, request, env);
        }
        if (mission.status !== 'open') {
          return jsonResponse({ error: 'This mission is closed to new teams.' }, 409, request, env);
        }
        const body = await readJsonBody<{ name?: string; goalNote?: string; responsibility?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const name = String(body.data.name ?? '').trim().slice(0, 64);
        const goalNote = String(body.data.goalNote ?? '').trim().slice(0, 240);
        const responsibility = String(body.data.responsibility ?? '').trim().slice(0, 100) || 'Team coordinator';
        if (name.length < 3) {
          return jsonResponse({ error: 'Team name must be at least 3 characters.' }, 400, request, env);
        }
        const dupName = await env.DB.prepare(
          `SELECT id FROM gaming_mission_teams WHERE mission_id = ? AND LOWER(name) = LOWER(?)`,
        )
          .bind(mission.id, name)
          .first<{ id: string }>();
        if (dupName) {
          return jsonResponse({ error: 'A team with that name already exists on this mission.' }, 409, request, env);
        }
        const alreadyMember = await env.DB.prepare(
          `SELECT t.id FROM gaming_mission_team_members m
           JOIN gaming_mission_teams t ON t.id = m.team_id
           WHERE t.mission_id = ? AND m.user_id = ?`,
        )
          .bind(mission.id, user.id)
          .first<{ id: string }>();
        if (alreadyMember) {
          return jsonResponse({ error: 'You are already part of a team for this mission.' }, 409, request, env);
        }
        const teamId = `team-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO gaming_mission_teams (id, mission_id, name, goal_note, created_by_user_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          ).bind(teamId, mission.id, name, goalNote, user.id, now),
          env.DB.prepare(
            `INSERT INTO gaming_mission_team_members (team_id, user_id, responsibility, joined_at)
             VALUES (?, ?, ?, ?)`,
          ).bind(teamId, user.id, responsibility, now),
        ]);
        return jsonResponse(
          {
            team: {
              id: teamId,
              missionId: mission.id,
              name,
              goalNote,
              createdByUserId: user.id,
              members: [
                {
                  userId: user.id,
                  username: user.username,
                  displayName: user.display_name,
                  responsibility,
                  joinedAt: now,
                },
              ],
              createdAt: now,
            },
          },
          201,
          request,
          env,
          { noStore: true },
        );
      }

      const joinTeamMatch = pathname.match(/^\/api\/gaming\/missions\/([^/]+)\/teams\/([^/]+)\/join$/);
      if (joinTeamMatch && method === 'POST') {
        const slug = decodeURIComponent(joinTeamMatch[1]).toLowerCase();
        const teamId = decodeURIComponent(joinTeamMatch[2]);
        const mission = await env.DB.prepare(`SELECT * FROM gaming_missions WHERE slug = ?`).bind(slug).first<MissionRow>();
        if (!mission) return jsonResponse({ error: 'Mission not found.' }, 404, request, env);
        const team = await env.DB.prepare(
          `SELECT id, mission_id, name, goal_note, created_by_user_id, created_at
           FROM gaming_mission_teams WHERE id = ? AND mission_id = ?`,
        )
          .bind(teamId, mission.id)
          .first<{ id: string; mission_id: string; name: string; goal_note: string; created_by_user_id: string; created_at: string }>();
        if (!team) return jsonResponse({ error: 'Team not found for this mission.' }, 404, request, env);
        const existingMember = await env.DB.prepare(
          `SELECT t.id FROM gaming_mission_team_members m
           JOIN gaming_mission_teams t ON t.id = m.team_id
           WHERE t.mission_id = ? AND m.user_id = ?`,
        )
          .bind(mission.id, user.id)
          .first<{ id: string }>();
        if (existingMember) {
          return jsonResponse(
            {
              error:
                existingMember.id === team.id
                  ? 'You are already a member of this team.'
                  : 'You are already part of another team on this mission.',
            },
            409,
            request,
            env,
          );
        }
        const memberCountRow = await env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM gaming_mission_team_members WHERE team_id = ?`,
        )
          .bind(team.id)
          .first<{ cnt: number }>();
        if (Number(memberCountRow?.cnt ?? 0) >= Number(mission.max_team_size)) {
          return jsonResponse(
            { error: `This team has reached its maximum size of ${mission.max_team_size}.` },
            409,
            request,
            env,
          );
        }
        const body = await readJsonBody<{ responsibility?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const responsibility = String(body.data.responsibility ?? '').trim().slice(0, 100);
        if (responsibility.length < 3) {
          return jsonResponse({ error: 'Describe your role or responsibility (at least 3 characters).' }, 400, request, env);
        }
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO gaming_mission_team_members (team_id, user_id, responsibility, joined_at)
           VALUES (?, ?, ?, ?)`,
        )
          .bind(team.id, user.id, responsibility, now)
          .run();
        const membersRes = await env.DB.prepare(
          `SELECT m.user_id, m.responsibility, m.joined_at, u.username, u.display_name
           FROM gaming_mission_team_members m JOIN users u ON u.id = m.user_id
           WHERE m.team_id = ? ORDER BY m.joined_at ASC`,
        )
          .bind(team.id)
          .all<{ user_id: string; responsibility: string; joined_at: string; username: string; display_name: string }>();
        return jsonResponse(
          {
            team: {
              id: team.id,
              missionId: team.mission_id,
              name: team.name,
              goalNote: team.goal_note,
              createdByUserId: team.created_by_user_id,
              members: (membersRes.results ?? []).map((m) => ({
                userId: m.user_id,
                username: m.username,
                displayName: m.display_name,
                responsibility: m.responsibility,
                joinedAt: m.joined_at,
              })),
              createdAt: team.created_at,
            },
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const submitMatch = pathname.match(/^\/api\/gaming\/missions\/([^/]+)\/(?:submit|submissions)$/);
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
        let linkedTeamId: string | null = null;
        if (body.data.teamId) {
          const teamCheck = await env.DB.prepare(
            `SELECT t.id FROM gaming_mission_teams t
             JOIN gaming_mission_team_members m ON m.team_id = t.id
             WHERE t.id = ? AND t.mission_id = ? AND m.user_id = ?`,
          )
            .bind(String(body.data.teamId), mission.id, user.id)
            .first<{ id: string }>();
          if (!teamCheck) {
            return jsonResponse({ error: 'You can only submit on behalf of a team you belong to.' }, 403, request, env);
          }
          linkedTeamId = teamCheck.id;
        } else if (mission.is_team_mission) {
          const ownTeam = await env.DB.prepare(
            `SELECT t.id FROM gaming_mission_teams t
             JOIN gaming_mission_team_members m ON m.team_id = t.id
             WHERE t.mission_id = ? AND m.user_id = ? LIMIT 1`,
          )
            .bind(mission.id, user.id)
            .first<{ id: string }>();
          linkedTeamId = ownTeam?.id ?? null;
        }
        const id = `gsub-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO gaming_submissions (id, mission_id, user_id, team_id, summary, evidence_url, status, review_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'submitted', '', ?)`,
        )
          .bind(id, mission.id, user.id, linkedTeamId, summary.slice(0, 1500), evidenceUrl, now)
          .run();
        return jsonResponse(
          {
            submission: {
              id,
              missionId: mission.id,
              missionSlug: mission.slug,
              userId: user.id,
              teamId: linkedTeamId,
              summary: summary.slice(0, 1500),
              evidenceUrl,
              status: 'submitted',
              reviewNote: '',
              createdAt: now,
            },
          },
          201,
          request,
          env,
          { noStore: true },
        );
      }

      return migrationPendingResponse(request, env, 'Draftwork Gaming');
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Gaming');
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'Duplicate team or membership entry.' }, 409, request, env);
      throw err;
    }
  }

  // Public reads (missions, leaderboards)
  if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Gaming');
  try {
    const url = new URL(request.url);
    if (pathname === '/api/gaming/missions' && method === 'GET') {
      const viewer = await resolveOptionalViewer();
      const canReview = Boolean(viewer && (viewer.platform_role === 'admin' || viewer.platform_role === 'moderator'));
      const track = (url.searchParams.get('track') ?? 'all').trim();
      const difficulty = (url.searchParams.get('difficulty') ?? 'all').trim();
      const clauses: string[] = ['1 = 1'];
      const binds: unknown[] = [];
      if (track !== 'all') {
        clauses.push('m.track = ?');
        binds.push(track);
      }
      if (difficulty !== 'all') {
        clauses.push('m.difficulty = ?');
        binds.push(difficulty);
      }
      const rows = await env.DB.prepare(
        `SELECT m.*,
                (SELECT COUNT(*) FROM gaming_mission_teams t WHERE t.mission_id = m.id) AS team_count,
                (SELECT COUNT(*) FROM gaming_submissions s WHERE s.mission_id = m.id) AS submission_count,
                (SELECT COUNT(*) FROM gaming_submissions s WHERE s.mission_id = m.id AND s.status = 'submitted') AS pending_review_count
         FROM gaming_missions m
         WHERE ${clauses.join(' AND ')}
         ORDER BY m.created_at DESC
         LIMIT 80`,
      )
        .bind(...binds)
        .all<MissionRow & { team_count: number; submission_count: number; pending_review_count: number }>();
      const missionsList = rows.results ?? [];
      const viewerTeamMap = new Map<string, { id: string; name: string; memberCount: number }>();
      const viewerSubMap = new Map<string, SubmissionStatus>();
      if (viewer && missionsList.length > 0) {
        const [viewerTeamsRes, viewerSubsRes] = await Promise.all([
          env.DB.prepare(
            `SELECT t.mission_id, t.id, t.name,
                    (SELECT COUNT(*) FROM gaming_mission_team_members tm2 WHERE tm2.team_id = t.id) AS member_count
             FROM gaming_mission_teams t
             JOIN gaming_mission_team_members tm ON tm.team_id = t.id
             WHERE tm.user_id = ?`,
          )
            .bind(viewer.id)
            .all<{ mission_id: string; id: string; name: string; member_count: number }>(),
          env.DB.prepare(
            `SELECT mission_id, status, created_at
             FROM gaming_submissions
             WHERE user_id = ?
             ORDER BY created_at DESC`,
          )
            .bind(viewer.id)
            .all<{ mission_id: string; status: SubmissionStatus; created_at: string }>(),
        ]);
        for (const t of viewerTeamsRes.results ?? []) {
          if (!viewerTeamMap.has(t.mission_id)) {
            viewerTeamMap.set(t.mission_id, {
              id: t.id,
              name: t.name,
              memberCount: Number(t.member_count ?? 1),
            });
          }
        }
        for (const s of viewerSubsRes.results ?? []) {
          if (!viewerSubMap.has(s.mission_id)) {
            viewerSubMap.set(s.mission_id, s.status);
          }
        }
      }
      return jsonResponse(
        {
          missions: missionsList.map((r) => ({
            ...mapMissionRow(r),
            teamCount: Number(r.team_count ?? 0),
            submissionCount: Number(r.submission_count ?? 0),
            viewerTeam: viewerTeamMap.get(r.id) ?? null,
            viewerSubmissionStatus: viewerSubMap.get(r.id) ?? null,
            pendingReviewCount: canReview ? Number(r.pending_review_count ?? 0) : 0,
          })),
          seasonId: GAMING_SEPARATION_INVARIANTS.currentSeasonId,
          seasonLabel: GAMING_SEPARATION_INVARIANTS.currentSeasonLabel,
        },
        200,
        request,
        env,
        { noStore: Boolean(viewer) },
      );
    }

    const detailMatch = pathname.match(/^\/api\/gaming\/missions\/([^/]+)$/);
    if (detailMatch && method === 'GET') {
      const slug = decodeURIComponent(detailMatch[1]).toLowerCase();
      const mission = await env.DB.prepare(`SELECT * FROM gaming_missions WHERE slug = ?`).bind(slug).first<MissionRow>();
      if (!mission) return jsonResponse({ error: 'Mission not found.' }, 404, request, env);
      const viewer = await resolveOptionalViewer();
      const canReview = Boolean(viewer && (viewer.platform_role === 'admin' || viewer.platform_role === 'moderator'));
      const [teamsRes, membersRes, subsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, mission_id, name, goal_note, created_by_user_id, created_at
           FROM gaming_mission_teams WHERE mission_id = ? ORDER BY created_at ASC`,
        )
          .bind(mission.id)
          .all<{ id: string; mission_id: string; name: string; goal_note: string; created_by_user_id: string; created_at: string }>(),
        env.DB.prepare(
          `SELECT m.team_id, m.user_id, m.responsibility, m.joined_at, u.username, u.display_name
           FROM gaming_mission_team_members m
           JOIN gaming_mission_teams t ON t.id = m.team_id
           JOIN users u ON u.id = m.user_id
           WHERE t.mission_id = ? ORDER BY m.joined_at ASC`,
        )
          .bind(mission.id)
          .all<{ team_id: string; user_id: string; responsibility: string; joined_at: string; username: string; display_name: string }>(),
        canReview
          ? env.DB.prepare(
              `SELECT s.id, s.mission_id, s.user_id, s.team_id, t.name AS team_name, s.summary, s.evidence_url, s.status,
                      s.review_note, s.reviewed_at, s.created_at, u.username, u.display_name, r.username AS reviewer_username
               FROM gaming_submissions s
               JOIN users u ON u.id = s.user_id
               LEFT JOIN gaming_mission_teams t ON t.id = s.team_id
               LEFT JOIN users r ON r.id = s.reviewer_user_id
               WHERE s.mission_id = ? ORDER BY s.created_at DESC`,
            )
              .bind(mission.id)
              .all<{
                id: string; mission_id: string; user_id: string; team_id: string | null; team_name: string | null;
                summary: string; evidence_url: string; status: SubmissionStatus; review_note: string;
                reviewed_at: string | null; created_at: string; username: string; display_name: string; reviewer_username: string | null;
              }>()
          : viewer
            ? env.DB.prepare(
                `SELECT s.id, s.mission_id, s.user_id, s.team_id, t.name AS team_name, s.summary, s.evidence_url, s.status,
                        s.review_note, s.reviewed_at, s.created_at, u.username, u.display_name, r.username AS reviewer_username
                 FROM gaming_submissions s
                 JOIN users u ON u.id = s.user_id
                 LEFT JOIN gaming_mission_teams t ON t.id = s.team_id
                 LEFT JOIN users r ON r.id = s.reviewer_user_id
                 WHERE s.mission_id = ? AND s.user_id = ? ORDER BY s.created_at DESC`,
              )
                .bind(mission.id, viewer.id)
                .all<{
                  id: string; mission_id: string; user_id: string; team_id: string | null; team_name: string | null;
                  summary: string; evidence_url: string; status: SubmissionStatus; review_note: string;
                  reviewed_at: string | null; created_at: string; username: string; display_name: string; reviewer_username: string | null;
                }>()
            : Promise.resolve({ results: [] }),
      ]);
      const membersByTeam = new Map<string, Array<{ userId: string; username: string; displayName: string; responsibility: string; joinedAt: string }>>();
      for (const m of membersRes.results ?? []) {
        const list = membersByTeam.get(m.team_id) ?? [];
        list.push({
          userId: m.user_id,
          username: m.username,
          displayName: m.display_name,
          responsibility: m.responsibility,
          joinedAt: m.joined_at,
        });
        membersByTeam.set(m.team_id, list);
      }
      return jsonResponse(
        {
          mission: mapMissionRow(mission),
          teams: (teamsRes.results ?? []).map((t) => ({
            id: t.id,
            missionId: t.mission_id,
            name: t.name,
            goalNote: t.goal_note,
            createdByUserId: t.created_by_user_id,
            members: membersByTeam.get(t.id) ?? [],
            createdAt: t.created_at,
          })),
          submissions: (subsRes.results ?? []).map((s) => ({
            id: s.id,
            missionId: s.mission_id,
            userId: s.user_id,
            username: s.username,
            displayName: s.display_name,
            teamId: s.team_id,
            teamName: s.team_name,
            summary: s.summary,
            evidenceUrl: s.evidence_url,
            status: s.status,
            reviewerUsername: s.reviewer_username,
            reviewNote: s.review_note,
            reviewedAt: s.reviewed_at,
            createdAt: s.created_at,
            isSample: false,
          })),
          canReview,
        },
        200,
        request,
        env,
        { noStore: Boolean(viewer) },
      );
    }

    if (pathname === '/api/gaming/leaderboards' && method === 'GET') {
      const rawScope = (url.searchParams.get('scope') ?? 'season').trim().toLowerCase();
      const rawTrack = (url.searchParams.get('track') ?? '').trim().toLowerCase();
      const validTracks = new Set(['engineering', 'nysor', 'team', 'community', 'seasonal']);
      const effectiveScope =
        rawScope === 'track' && validTracks.has(rawTrack)
          ? rawTrack
          : rawScope === 'overall' || rawScope === 'season' || validTracks.has(rawScope)
            ? rawScope
            : 'season';
      // Derive leaderboards strictly from accepted solo & team submissions joined with missions.
      const [acceptedSubsRes, teamMembersRes, usersRes] = await Promise.all([
        env.DB.prepare(
          `SELECT s.id AS submission_id, s.user_id, s.team_id, s.mission_id, m.title, m.track,
                  m.season_id, m.points_reward, s.reviewed_at, s.created_at
           FROM gaming_submissions s
           JOIN gaming_missions m ON m.id = s.mission_id
           WHERE s.status = 'accepted'`,
        ).all<DerivedGamingSubmissionRow & { team_id: string | null }>(),
        env.DB.prepare(`SELECT team_id, user_id FROM gaming_mission_team_members`).all<{ team_id: string; user_id: string }>(),
        env.DB.prepare(`SELECT id, username, display_name FROM users`).all<{ id: string; username: string; display_name: string }>(),
      ]);
      const membersByTeam = new Map<string, string[]>();
      for (const tm of teamMembersRes.results ?? []) {
        const list = membersByTeam.get(tm.team_id) ?? [];
        list.push(tm.user_id);
        membersByTeam.set(tm.team_id, list);
      }
      const userMap = new Map((usersRes.results ?? []).map((u) => [u.id, u]));
      const byUser = new Map<string, { scopedPoints: number; totalPoints: number; submissionIds: Set<string> }>();
      for (const s of acceptedSubsRes.results ?? []) {
        const recipients =
          s.team_id && (membersByTeam.get(s.team_id)?.length ?? 0) > 0
            ? Array.from(new Set(membersByTeam.get(s.team_id)!))
            : [s.user_id];
        const matchesScope =
          effectiveScope === 'overall' ||
          (effectiveScope === 'season' && s.season_id === GAMING_SEPARATION_INVARIANTS.currentSeasonId) ||
          (validTracks.has(effectiveScope) && s.track === effectiveScope);
        const pts = Number(s.points_reward ?? 0);
        for (const uid of recipients) {
          const agg = byUser.get(uid) ?? { scopedPoints: 0, totalPoints: 0, submissionIds: new Set<string>() };
          agg.totalPoints += pts;
          if (matchesScope) {
            agg.scopedPoints += pts;
            agg.submissionIds.add(s.submission_id);
          }
          byUser.set(uid, agg);
        }
      }
      const sorted = Array.from(byUser.entries())
        .filter(([, agg]) => agg.scopedPoints > 0)
        .map(([uid, agg]) => {
          const u = userMap.get(uid);
          const displayName = u?.display_name ?? 'Member';
          const username = u?.username ?? uid;
          const progression = computePlayerProgression([
            {
              id: 'lb-total',
              userId: uid,
              delta: agg.totalPoints,
              track: 'engineering',
              seasonId: GAMING_SEPARATION_INVARIANTS.currentSeasonId,
              missionId: '',
              submissionId: '',
              reason: '',
              idempotencyKey: `lb:${uid}`,
              createdAt: '',
            },
          ]);
          return {
            userId: uid,
            username,
            displayName,
            scopedPoints: agg.scopedPoints,
            totalPoints: agg.totalPoints,
            points: agg.scopedPoints,
            level: progression.level,
            levelTitle: progression.levelTitle,
            completedMissions: agg.submissionIds.size,
            isSample: false,
          };
        })
        .sort((a, b) => b.scopedPoints - a.scopedPoints || a.displayName.localeCompare(b.displayName))
        .slice(0, 50)
        .map((row, i) => ({ rank: i + 1, ...row }));
      return jsonResponse(
        {
          scope: effectiveScope,
          track: validTracks.has(effectiveScope) ? effectiveScope : rawTrack || null,
          seasonId: GAMING_SEPARATION_INVARIANTS.currentSeasonId,
          seasonLabel: GAMING_SEPARATION_INVARIANTS.currentSeasonLabel,
          entries: sorted,
          note: 'Contextual leaderboards reflect verified Gaming XP from accepted mission submissions only — never Draftwork Points (DP), popularity, or Professional Reputation.',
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
