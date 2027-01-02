import {
  NYSOR_DIFFICULTY_META,
  NYSOR_DISCUSSION_ROOMS,
  NYSOR_LOBBY_INVARIANTS,
  NYSOR_RANK_BY_ID,
  NYSOR_RANK_TIERS,
  NYSOR_REVIEW_TIER_META,
  NYSOR_SPECIALIZATIONS,
  buildLobbyPermissions,
  canCreateQuestForDifficulty,
  canDecomposeObjective,
  canPostInRoom,
  canReadRoom,
  canReviewNysorSubmission,
  computeContributorRank,
  normalizeLobbyStringList,
  type NysorProgressionEntry,
  type NysorQuestDifficulty,
  type NysorRankId,
  type NysorReviewTier,
  type NysorRoomId,
  type NysorSpecializationId,
  type NysorSubmissionStatus,
} from '../../src/lib/nysorLobby.ts';
import { computeNysorQuestDp } from '../../src/lib/unifiedEconomy.ts';
import {
  buildInsertRewardEventStatement,
  prepareRewardEvent,
  processRewardEventById,
  type RewardEventOutcome,
} from './dpService.ts';
import { isSafeHttpUrl } from '../../src/lib/validation.ts';
import { isMissingSchemaError, isUniqueConstraintError, normalizeSlug, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type GetOptionalUserFn = () => Promise<UserRow | null>;

const NYSOR_REPO_SNAPSHOT = Object.freeze({
  repo: 'cold-owl/project-nysor',
  url: 'https://github.com/cold-owl/project-nysor',
  inspectedCommitSha: 'cf4309cbad54643a82b3778f2438e6b2dcc62c31',
  lastPushedAt: '2026-08-28T16:36:42Z',
  inspectedOn: '2026-12-22',
  isLiveSync: false,
  note: 'Quest file paths, CMake test targets, and open issue numbers (#22–#28) reflect a read-only public GitHub API inspection of HEAD cf4309cb. No webhook or write access to project-nysor is configured.',
  openIssues: [
    { number: 22, title: 'Define and implement initial Block representation', url: 'https://github.com/cold-owl/project-nysor/issues/22' },
    { number: 23, title: 'Implement a minimal Block Graph prototype', url: 'https://github.com/cold-owl/project-nysor/issues/23' },
    { number: 24, title: 'Implement graph validation', url: 'https://github.com/cold-owl/project-nysor/issues/24' },
    { number: 25, title: 'Prototype Graph → IR conversion', url: 'https://github.com/cold-owl/project-nysor/issues/25' },
    { number: 26, title: 'Prototype dependency-based scheduling', url: 'https://github.com/cold-owl/project-nysor/issues/26' },
    { number: 27, title: 'Investigate graph optimization opportunities', url: 'https://github.com/cold-owl/project-nysor/issues/27' },
    { number: 28, title: 'Build a tiny 2D proof of concept', url: 'https://github.com/cold-owl/project-nysor/issues/28' },
  ],
});

interface QuestRow {
  id: string;
  slug: string;
  parent_quest_id: string | null;
  title: string;
  specialization: NysorSpecializationId;
  difficulty: NysorQuestDifficulty;
  target_min_rank: NysorRankId;
  target_max_rank: NysorRankId;
  review_tier: NysorReviewTier;
  objective: string;
  context: string;
  expected_outcome: string;
  acceptance_criteria_json: string;
  dependencies_json: string;
  subtasks_json: string;
  verification_requirements: string;
  doc_url: string | null;
  reward_points: number;
  status: 'open' | 'closed';
  is_sample: number;
  created_by_user_id: string;
  created_at: string;
  github_issue_number?: number | null;
  repo_paths_json?: string | null;
  cmake_test_target?: string | null;
  closed_at?: string | null;
}

interface DerivedNysorRow {
  submission_id: string;
  user_id: string;
  quest_id: string;
  title: string;
  specialization: NysorSpecializationId;
  difficulty: NysorQuestDifficulty;
  reward_points: number;
  reviewed_at: string | null;
  created_at: string;
}

function migrationPendingResponse(request: Request, env: Env, feature: string, migration = '0015_v8_nysor_lobby.sql'): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration ${migration} (Nysor Ranked Contributor Lobby), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: migration,
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

function toRole(user: UserRow): 'user' | 'moderator' | 'admin' {
  if (user.platform_role === 'admin') return 'admin';
  if (user.platform_role === 'moderator') return 'moderator';
  return 'user';
}

function mapDerivedNysorRow(r: DerivedNysorRow): NysorProgressionEntry {
  return {
    id: `nxp-${r.submission_id}`,
    userId: r.user_id,
    delta: Number(r.reward_points),
    specialization: r.specialization,
    difficulty: r.difficulty,
    questId: r.quest_id,
    submissionId: r.submission_id,
    reason: `Accepted quest: ${r.title}`,
    idempotencyKey: `nysor-accept:${r.submission_id}`,
    createdAt: r.reviewed_at || r.created_at,
  };
}

async function computeUserRankFromDb(env: Env, userId: string) {
  const [progRes, revCountRow, rankRow] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id AS submission_id, s.user_id, s.quest_id, q.title, q.specialization,
              q.difficulty, q.reward_points, s.reviewed_at, s.created_at
       FROM nysor_quest_submissions s
       JOIN nysor_quests q ON q.id = s.quest_id
       WHERE s.user_id = ? AND s.status = 'accepted'
       ORDER BY COALESCE(s.reviewed_at, s.created_at) DESC, s.id DESC`,
    )
      .bind(userId)
      .all<DerivedNysorRow>(),
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM nysor_quest_submissions WHERE reviewer_user_id = ? AND status = ?')
      .bind(userId, 'accepted')
      .first<{ cnt: number }>(),
    env.DB.prepare('SELECT appointed_rank FROM nysor_contributor_ranks WHERE user_id = ?')
      .bind(userId)
      .first<{ appointed_rank: NysorRankId | null }>(),
  ]);
  const entries = (progRes.results ?? []).map(mapDerivedNysorRow);
  return {
    entries,
    computed: computeContributorRank({
      entries,
      verifiedReviewsCount: Number(revCountRow?.cnt ?? 0),
      appointedRank: rankRow?.appointed_rank ?? null,
    }),
  };
}

async function appendAuditEvent(
  env: Env,
  actor: { id: string | null; label: string },
  action: string,
  targetType: string,
  targetId: string,
  detail = '',
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO nysor_lobby_audit_events (id, actor_user_id, actor_label, action, target_type, target_id, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(`nla-${crypto.randomUUID()}`, actor.id, actor.label, action, targetType, targetId, detail.slice(0, 400), new Date().toISOString())
      .run();
  } catch {
    // Non-fatal if migration 0016 audit table is not yet applied on a 0015-only staging DB
  }
}

async function resolveRankMapForUsers(
  env: Env,
  userIds: string[],
): Promise<Map<string, NysorRankId>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  const rankMap = new Map<string, NysorRankId>();
  if (uniqueIds.length === 0) return rankMap;
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const [progRes, revRes, appRes] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id AS submission_id, s.user_id, s.quest_id, q.title, q.specialization,
              q.difficulty, q.reward_points, s.reviewed_at, s.created_at
       FROM nysor_quest_submissions s
       JOIN nysor_quests q ON q.id = s.quest_id
       WHERE s.status = 'accepted' AND s.user_id IN (${placeholders})`,
    )
      .bind(...uniqueIds)
      .all<DerivedNysorRow>()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT reviewer_user_id, COUNT(*) AS cnt FROM nysor_quest_submissions
       WHERE status = 'accepted' AND reviewer_user_id IN (${placeholders}) GROUP BY reviewer_user_id`,
    )
      .bind(...uniqueIds)
      .all<{ reviewer_user_id: string; cnt: number }>()
      .catch(() => ({ results: [] })),
    env.DB.prepare(`SELECT user_id, appointed_rank FROM nysor_contributor_ranks WHERE user_id IN (${placeholders})`)
      .bind(...uniqueIds)
      .all<{ user_id: string; appointed_rank: NysorRankId | null }>()
      .catch(() => ({ results: [] })),
  ]);
  const entriesByUser = new Map<string, NysorProgressionEntry[]>();
  for (const r of progRes.results ?? []) {
    const list = entriesByUser.get(r.user_id) ?? [];
    list.push(mapDerivedNysorRow(r));
    entriesByUser.set(r.user_id, list);
  }
  const revCounts = new Map((revRes.results ?? []).map((r) => [r.reviewer_user_id, Number(r.cnt)]));
  const appointed = new Map((appRes.results ?? []).map((r) => [r.user_id, r.appointed_rank]));
  for (const uid of uniqueIds) {
    const computed = computeContributorRank({
      entries: entriesByUser.get(uid) ?? [],
      verifiedReviewsCount: revCounts.get(uid) ?? 0,
      appointedRank: appointed.get(uid) ?? null,
    });
    rankMap.set(uid, computed.rank.id);
  }
  return rankMap;
}

interface QuestMapExtras {
  claimsCount?: number;
  childrenTotal?: number;
  childrenCompleted?: number;
  parentSlug?: string | null;
  parentTitle?: string | null;
  createdByName?: string;
  createdByRank?: NysorRankId;
  viewerClaimed?: boolean;
  viewerSubmissionStatus?: NysorSubmissionStatus | null;
  submissionCount?: number;
  acceptedCount?: number;
}

function mapQuestRow(row: QuestRow, extras?: QuestMapExtras) {
  const total = extras?.childrenTotal ?? 0;
  const done = extras?.childrenCompleted ?? 0;
  const claimsCount = extras?.claimsCount ?? 0;
  return {
    id: row.id,
    slug: row.slug,
    parentQuestId: row.parent_quest_id,
    parentSlug: extras?.parentSlug ?? null,
    parentTitle: extras?.parentTitle ?? null,
    title: row.title,
    specialization: row.specialization,
    difficulty: row.difficulty,
    targetMinRank: row.target_min_rank,
    targetMaxRank: row.target_max_rank,
    reviewTier: row.review_tier,
    objective: row.objective,
    context: row.context,
    expectedOutcome: row.expected_outcome,
    acceptanceCriteria: safeJsonParse<string[]>(row.acceptance_criteria_json, []),
    dependencies: safeJsonParse<string[]>(row.dependencies_json, []),
    subtasks: safeJsonParse<string[]>(row.subtasks_json, []),
    verificationRequirements: row.verification_requirements,
    docUrl: row.doc_url,
    rewardPoints: Number(row.reward_points),
    status: row.status,
    isSample: Boolean(row.is_sample),
    createdByUserId: row.created_by_user_id,
    createdByName: extras?.createdByName ?? 'Contributor',
    createdByRank: extras?.createdByRank ?? 'recruit',
    createdAt: row.created_at,
    githubIssueNumber: row.github_issue_number ?? null,
    repoPaths: safeJsonParse<string[]>(row.repo_paths_json, []),
    cmakeTestTarget: row.cmake_test_target ?? null,
    closedAt: row.closed_at ?? null,
    claimsCount,
    activeClaimsCount: claimsCount,
    childrenCount: total,
    childrenTotalCount: total,
    childrenCompletedCount: done,
    childrenProgressPercent: total === 0 ? 100 : Math.round((done / total) * 100),
    objectiveReadyForClosure: total > 0 && done === total,
    viewerClaimed: extras?.viewerClaimed ?? false,
    viewerSubmissionStatus: extras?.viewerSubmissionStatus ?? null,
    submissionCount: extras?.submissionCount ?? 0,
    ...(typeof extras?.acceptedCount === 'number' ? { acceptedCount: extras.acceptedCount } : {}),
  };
}

/**
 * Cloudflare Worker handler for Nysor Ranked Contributor Lobby (/api/nysor/lobby/*).
 * - Serves pure metadata directly.
 * - Enforces 401/403 authentication and access checks FIRST.
 * - Executes real parameterized D1 SQL when migrations 0015–0016 are applied.
 * - Gracefully returns honest 501 migration_pending on unmigrated production D1 baselines.
 */
export async function handleV8NysorLobbyWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser?: GetOptionalUserFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/nysor/lobby')) return null;

  let stewardAuthedUser: UserRow | null = null;
  const isV9Route =
    /\/(claim|close|verify-github|replies)$/.test(pathname) ||
    pathname === '/api/nysor/lobby/audit' ||
    pathname === '/api/nysor/lobby/repo-snapshot';

  if (pathname === '/api/nysor/lobby/meta' && method === 'GET') {
    return jsonResponse(
      {
        ranks: NYSOR_RANK_TIERS,
        specializations: NYSOR_SPECIALIZATIONS,
        difficulties: NYSOR_DIFFICULTY_META,
        reviewTiers: NYSOR_REVIEW_TIER_META,
        rooms: NYSOR_DISCUSSION_ROOMS,
        invariants: NYSOR_LOBBY_INVARIANTS,
        repoSnapshot: NYSOR_REPO_SNAPSHOT,
        note:
          'Nysor remains an independent engineering project. Progression ranks organize mentorship and quest responsibility — they never purchase authority, guarantee an opinion is correct, or convert into Draftwork Points (DP) or automatic Professional Reputation. Eligible accepted quests award DP via the centralized DP service.',
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/nysor/lobby/repo-snapshot' && method === 'GET') {
    return jsonResponse(NYSOR_REPO_SNAPSHOT, 200, request, env);
  }

  // Restricted Steward coordination room requires auth and rank/role before DB
  if (pathname === '/api/nysor/lobby/rooms/steward-notes/posts') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    stewardAuthedUser = user;
    const role = toRole(user);
    if (role !== 'admin' && role !== 'moderator') {
      if (!env.DB) {
        return jsonResponse(
          { error: 'Steward Coordination requires Principal, Steward, or platform moderator/admin authority.' },
          403,
          request,
          env,
          { noStore: true },
        );
      }
      try {
        const { computed } = await computeUserRankFromDb(env, user.id);
        const roomMeta = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === 'steward-notes')!;
        if (!canReadRoom(roomMeta, computed.rank.id, role)) {
          return jsonResponse(
            { error: 'Steward Coordination requires Principal, Steward, or platform moderator/admin authority.' },
            403,
            request,
            env,
            { noStore: true },
          );
        }
      } catch (err) {
        if (isMissingSchemaError(err)) {
          return jsonResponse(
            { error: 'Steward Coordination requires Principal, Steward, or platform moderator/admin authority.' },
            403,
            request,
            env,
            { noStore: true },
          );
        }
        throw err;
      }
    }
    if (!env.DB) return migrationPendingResponse(request, env, 'Steward Coordination room');
  }

  // Protected reads & mutations: 401 before DB
  if (pathname === '/api/nysor/lobby/me' || method !== 'GET') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (!env.DB) {
      return migrationPendingResponse(
        request,
        env,
        'Nysor Ranked Contributor Lobby',
        isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
      );
    }
    const role = toRole(user);
    const actorLabel = user.display_name || user.username;
    try {
      if (pathname === '/api/nysor/lobby/me' && method === 'GET') {
        const [{ entries, computed }, subsRes, claimsRes] = await Promise.all([
          computeUserRankFromDb(env, user.id),
          env.DB.prepare(
            `SELECT s.*, q.slug AS quest_slug, q.title AS quest_title
             FROM nysor_quest_submissions s JOIN nysor_quests q ON q.id = s.quest_id
             WHERE s.user_id = ? ORDER BY s.created_at DESC`,
          ).bind(user.id).all<{
            id: string;
            quest_id: string;
            quest_slug: string;
            quest_title: string;
            summary: string;
            evidence_url: string;
            status: NysorSubmissionStatus;
            review_note: string;
            created_at: string;
          }>(),
          env.DB.prepare(
            `SELECT q.slug, q.title, c.note, c.claimed_at
             FROM nysor_quest_claims c JOIN nysor_quests q ON q.id = c.quest_id
             WHERE c.user_id = ? ORDER BY c.claimed_at DESC`,
          ).bind(user.id).all<{ slug: string; title: string; note: string; claimed_at: string }>(),
        ]);
        return jsonResponse(
          {
            rank: computed,
            permissions: buildLobbyPermissions(computed.rank.id, role),
            ledger: entries,
            claims: (claimsRes.results ?? []).map((c) => ({ slug: c.slug, title: c.title, note: c.note, claimedAt: c.claimed_at })),
            submissions: (subsRes.results ?? []).map((s) => ({
              id: s.id,
              questId: s.quest_id,
              questSlug: s.quest_slug,
              questTitle: s.quest_title,
              summary: s.summary,
              evidenceUrl: s.evidence_url,
              status: s.status,
              reviewNote: s.review_note,
              createdAt: s.created_at,
            })),
            invariants: NYSOR_LOBBY_INVARIANTS,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      // Create quest (rank-gated)
      if (pathname === '/api/nysor/lobby/quests' && method === 'POST') {
        const { computed } = await computeUserRankFromDb(env, user.id);
        const body = await readJsonBody<{
          title?: string;
          slug?: string;
          parentQuestId?: string | null;
          specialization?: NysorSpecializationId;
          difficulty?: NysorQuestDifficulty;
          targetMinRank?: NysorRankId;
          targetMaxRank?: NysorRankId;
          reviewTier?: NysorReviewTier;
          objective?: string;
          context?: string;
          expectedOutcome?: string;
          acceptanceCriteria?: string | string[];
          dependencies?: string | string[];
          subtasks?: string | string[];
          verificationRequirements?: string;
          rewardPoints?: number;
          docUrl?: string | null;
          githubIssueNumber?: number | null;
          repoPaths?: string[];
          cmakeTestTarget?: string | null;
        }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const diff = body.data.difficulty ?? 'beginner';
        const perm = canCreateQuestForDifficulty(computed.rank.id, diff, role);
        if (!perm.ok) return jsonResponse({ error: perm.reason }, 403, request, env);
        if (body.data.parentQuestId && !canDecomposeObjective(computed.rank.id, role)) {
          return jsonResponse({ error: 'Reach Specialist rank to decompose objectives into child quests.' }, 403, request, env);
        }
        const title = String(body.data.title ?? '').trim();
        const slug = normalizeSlug(body.data.slug || title);
        const reward = Math.max(20, Math.min(320, Math.trunc(Number(body.data.rewardPoints ?? 40))));
        if (title.length < 5 || !slug) return jsonResponse({ error: 'Provide a descriptive quest title (min 5 chars).' }, 400, request, env);
        const acceptanceCriteria = normalizeLobbyStringList(body.data.acceptanceCriteria, 8, 200);
        const dependencies = normalizeLobbyStringList(body.data.dependencies, 6, 160);
        const subtasks = normalizeLobbyStringList(body.data.subtasks, 8, 180);
        const repoPaths = Array.isArray(body.data.repoPaths)
          ? body.data.repoPaths.map((p) => String(p ?? '').trim()).filter(Boolean).slice(0, 8)
          : [];
        const docUrl = body.data.docUrl && isSafeHttpUrl(body.data.docUrl) ? body.data.docUrl : null;
        const githubIssueNumber = body.data.githubIssueNumber ? Math.trunc(Number(body.data.githubIssueNumber)) : null;
        const cmakeTestTarget = body.data.cmakeTestTarget ? String(body.data.cmakeTestTarget).trim().slice(0, 80) : null;
        const objective = String(body.data.objective ?? '').trim().slice(0, 600);
        const context = String(body.data.context ?? '').trim().slice(0, 1000);
        const expectedOutcome = String(body.data.expectedOutcome ?? '').trim().slice(0, 600);
        const verificationRequirements = String(body.data.verificationRequirements ?? 'Independent review').trim().slice(0, 400);
        const id = `nq-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        const spec = body.data.specialization ?? 'graphs';
        const targetMinRank = body.data.targetMinRank ?? 'recruit';
        const targetMaxRank = body.data.targetMaxRank ?? 'initiate';
        const reviewTier = body.data.reviewTier ?? 'domain_specialist';
        await env.DB.prepare(
          `INSERT INTO nysor_quests (id, slug, parent_quest_id, title, specialization, difficulty, target_min_rank, target_max_rank, review_tier, objective, context, expected_outcome, acceptance_criteria_json, dependencies_json, subtasks_json, verification_requirements, doc_url, reward_points, status, is_sample, created_by_user_id, created_at, github_issue_number, repo_paths_json, cmake_test_target)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?, ?, ?)`,
        )
          .bind(
            id,
            slug,
            body.data.parentQuestId ?? null,
            title.slice(0, 140),
            spec,
            diff,
            targetMinRank,
            targetMaxRank,
            reviewTier,
            objective,
            context,
            expectedOutcome,
            JSON.stringify(acceptanceCriteria),
            JSON.stringify(dependencies),
            JSON.stringify(subtasks),
            verificationRequirements,
            docUrl,
            reward,
            user.id,
            now,
            githubIssueNumber,
            JSON.stringify(repoPaths),
            cmakeTestTarget,
          )
          .run();
        await appendAuditEvent(env, { id: user.id, label: actorLabel }, 'nysor.quest.created', 'nysor_quest', id, `${diff} · ${title}`);
        const createdQuest = mapQuestRow(
          {
            id,
            slug,
            parent_quest_id: body.data.parentQuestId ?? null,
            title: title.slice(0, 140),
            specialization: spec,
            difficulty: diff,
            target_min_rank: targetMinRank,
            target_max_rank: targetMaxRank,
            review_tier: reviewTier,
            objective,
            context,
            expected_outcome: expectedOutcome,
            acceptance_criteria_json: JSON.stringify(acceptanceCriteria),
            dependencies_json: JSON.stringify(dependencies),
            subtasks_json: JSON.stringify(subtasks),
            verification_requirements: verificationRequirements,
            doc_url: docUrl,
            reward_points: reward,
            status: 'open',
            is_sample: 0,
            created_by_user_id: user.id,
            created_at: now,
            github_issue_number: githubIssueNumber,
            repo_paths_json: JSON.stringify(repoPaths),
            cmake_test_target: cmakeTestTarget,
            closed_at: null,
          },
          {
            createdByName: actorLabel,
            createdByRank: computed.rank.id,
          },
        );
        return jsonResponse({ id, slug, status: 'open', quest: createdQuest }, 201, request, env, { noStore: true });
      }

      // Claim / Leave quest
      const claimMatch = pathname.match(/^\/api\/nysor\/lobby\/quests\/([^/]+)\/claim$/);
      if (claimMatch && (method === 'POST' || method === 'DELETE')) {
        const slug = decodeURIComponent(claimMatch[1]).toLowerCase();
        const quest = await env.DB.prepare('SELECT id, title, status FROM nysor_quests WHERE slug = ?').bind(slug).first<{ id: string; title: string; status: string }>();
        if (!quest) return jsonResponse({ error: 'Quest not found.' }, 404, request, env);
        if (method === 'DELETE') {
          await env.DB.prepare('DELETE FROM nysor_quest_claims WHERE quest_id = ? AND user_id = ?').bind(quest.id, user.id).run();
          await appendAuditEvent(env, { id: user.id, label: actorLabel }, 'nysor.quest.left', 'nysor_quest', quest.id, quest.title);
          return jsonResponse({ claimed: false }, 200, request, env, { noStore: true });
        }
        if (quest.status !== 'open') return jsonResponse({ error: 'Cannot claim a closed quest.' }, 409, request, env);
        const body = await readJsonBody<{ note?: string }>(request);
        const note = body.ok ? String(body.data?.note ?? '').trim().slice(0, 240) : '';
        await env.DB.prepare('INSERT INTO nysor_quest_claims (quest_id, user_id, note, claimed_at) VALUES (?, ?, ?, ?)')
          .bind(quest.id, user.id, note, new Date().toISOString())
          .run();
        await appendAuditEvent(env, { id: user.id, label: actorLabel }, 'nysor.quest.claimed', 'nysor_quest', quest.id, note || quest.title);
        return jsonResponse({ claimed: true }, 201, request, env, { noStore: true });
      }

      // Close quest / parent objective guard (409 while child quests remain unaccepted)
      const closeMatch = pathname.match(/^\/api\/nysor\/lobby\/quests\/([^/]+)\/close$/);
      if (closeMatch && method === 'POST') {
        const slug = decodeURIComponent(closeMatch[1]).toLowerCase();
        const quest = await env.DB.prepare('SELECT id, title, created_by_user_id, status FROM nysor_quests WHERE slug = ?')
          .bind(slug)
          .first<{ id: string; title: string; created_by_user_id: string; status: string }>();
        if (!quest) return jsonResponse({ error: 'Quest not found.' }, 404, request, env);
        const { computed } = await computeUserRankFromDb(env, user.id);
        const canClose =
          role === 'admin' ||
          role === 'moderator' ||
          computed.rank.id === 'steward' ||
          quest.created_by_user_id === user.id;
        if (!canClose) return jsonResponse({ error: 'Only the quest creator, a Steward, or a moderator can close this quest.' }, 403, request, env);
        const children = await env.DB.prepare('SELECT id, status FROM nysor_quests WHERE parent_quest_id = ?').bind(quest.id).all<{ id: string; status: string }>();
        const childList = children.results ?? [];
        if (childList.length > 0) {
          const acceptedRow = await env.DB.prepare(
            `SELECT COUNT(DISTINCT q.id) AS cnt
             FROM nysor_quests q
             JOIN nysor_quest_submissions s ON s.quest_id = q.id AND s.status = 'accepted'
             WHERE q.parent_quest_id = ?`,
          ).bind(quest.id).first<{ cnt: number }>();
          const completed = Number(acceptedRow?.cnt ?? 0);
          if (completed < childList.length) {
            return jsonResponse(
              {
                error: `Cannot close parent objective: ${childList.length - completed} of ${childList.length} child quests still lack an accepted submission.`,
              },
              409,
              request,
              env,
            );
          }
        }
        const now = new Date().toISOString();
        await env.DB.prepare("UPDATE nysor_quests SET status = 'closed', closed_at = ? WHERE id = ?").bind(now, quest.id).run();
        await appendAuditEvent(env, { id: user.id, label: actorLabel }, 'nysor.quest.closed', 'nysor_quest', quest.id, quest.title);
        return jsonResponse({ status: 'closed', closedAt: now }, 200, request, env, { noStore: true });
      }

      // Submit or revise quest evidence (supports both /submissions and /submit)
      const submitMatch = pathname.match(/^\/api\/nysor\/lobby\/quests\/([^/]+)\/(?:submit|submissions)$/);
      if (submitMatch && method === 'POST') {
        const slug = decodeURIComponent(submitMatch[1]).toLowerCase();
        const quest = await env.DB.prepare('SELECT id, title, status FROM nysor_quests WHERE slug = ?').bind(slug).first<{ id: string; title: string; status: string }>();
        if (!quest) return jsonResponse({ error: 'Quest not found.' }, 404, request, env);
        if (quest.status !== 'open') return jsonResponse({ error: 'Cannot submit to a closed quest.' }, 409, request, env);
        const body = await readJsonBody<{ summary?: string; evidenceUrl?: string; revisionOfSubmissionId?: string | null }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const summary = String(body.data.summary ?? '').trim();
        const evidenceUrl = String(body.data.evidenceUrl ?? '').trim();
        if (summary.length < 15) return jsonResponse({ error: 'Provide a factual summary of at least 15 characters.' }, 400, request, env);
        if (!isSafeHttpUrl(evidenceUrl)) return jsonResponse({ error: 'Provide a valid http(s) evidence URL.' }, 400, request, env);
        const revisionOf = body.data.revisionOfSubmissionId ? String(body.data.revisionOfSubmissionId).trim() : null;
        if (revisionOf) {
          const prior = await env.DB.prepare(
            'SELECT id FROM nysor_quest_submissions WHERE id = ? AND quest_id = ? AND user_id = ?',
          )
            .bind(revisionOf, quest.id, user.id)
            .first<{ id: string }>();
          if (!prior) {
            return jsonResponse({ error: 'Revision target submission not found for your account on this quest.' }, 400, request, env);
          }
        }
        const id = `nqs-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO nysor_quest_submissions (id, quest_id, user_id, summary, evidence_url, status, review_note, revision_of_submission_id, created_at)
           VALUES (?, ?, ?, ?, ?, 'submitted', '', ?, ?)`,
        )
          .bind(id, quest.id, user.id, summary.slice(0, 1500), evidenceUrl, revisionOf, now)
          .run();
        await appendAuditEvent(
          env,
          { id: user.id, label: actorLabel },
          revisionOf ? 'nysor.submission.revised' : 'nysor.submission.created',
          'nysor_quest',
          quest.id,
          id,
        );
        return jsonResponse(
          {
            submission: {
              id,
              status: 'submitted',
              createdAt: now,
              githubVerification: {
                status: 'unverified',
                summary: 'Saved for independent human review. Automated GitHub verification is not enabled on this Worker.',
              },
            },
          },
          201,
          request,
          env,
          { noStore: true },
        );
      }

      // Honest GitHub verification endpoint (checks auth + existence, never fakes success)
      const verifyGithubMatch = pathname.match(/^\/api\/nysor\/lobby\/submissions\/([^/]+)\/verify-github$/);
      if (verifyGithubMatch && method === 'POST') {
        const subId = decodeURIComponent(verifyGithubMatch[1]);
        const sub = await env.DB.prepare('SELECT id, evidence_url FROM nysor_quest_submissions WHERE id = ?')
          .bind(subId)
          .first<{ id: string; evidence_url: string }>();
        if (!sub) return jsonResponse({ error: 'Submission not found.' }, 404, request, env);
        return jsonResponse(
          {
            error: 'Live GitHub verification is not configured on this Worker. Reviewers should inspect the linked evidence URL directly.',
            status: 'provider_unconfigured',
            evidenceUrl: sub.evidence_url,
          },
          501,
          request,
          env,
          { noStore: true },
        );
      }

      // Domain-scoped independent review
      const reviewMatch = pathname.match(/^\/api\/nysor\/lobby\/submissions\/([^/]+)\/review$/);
      if (reviewMatch && method === 'POST') {
        const subId = decodeURIComponent(reviewMatch[1]);
        const sub = await env.DB.prepare(
          `SELECT s.id, s.quest_id, s.user_id, s.status, q.created_by_user_id, q.specialization, q.difficulty, q.review_tier, q.reward_points, q.title
           FROM nysor_quest_submissions s JOIN nysor_quests q ON q.id = s.quest_id
           WHERE s.id = ?`,
        )
          .bind(subId)
          .first<{
            id: string;
            quest_id: string;
            user_id: string;
            status: NysorSubmissionStatus;
            created_by_user_id: string;
            specialization: NysorSpecializationId;
            difficulty: NysorQuestDifficulty;
            review_tier: NysorReviewTier;
            reward_points: number;
            title: string;
          }>();
        if (!sub) return jsonResponse({ error: 'Submission not found.' }, 404, request, env);
        const { computed } = await computeUserRankFromDb(env, user.id);
        const specLevel = computed.specializations.find((s) => s.id === sub.specialization)?.level ?? 0;
        const perm = canReviewNysorSubmission({
          reviewerUserId: user.id,
          submitterUserId: sub.user_id,
          questCreatorUserId: sub.created_by_user_id,
          reviewerRank: computed.rank.id,
          reviewerSpecLevel: specLevel,
          reviewerPlatformRole: role,
          reviewTier: sub.review_tier,
          currentStatus: sub.status,
        });
        if (!perm.ok) return jsonResponse({ error: perm.reason }, sub.status === 'accepted' ? 409 : 403, request, env);
        const body = await readJsonBody<{ decision?: NysorSubmissionStatus; note?: string; reviewNote?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const decision = body.data.decision;
        if (decision !== 'accepted' && decision !== 'changes_requested' && decision !== 'rejected') {
          return jsonResponse({ error: 'Decision must be accepted, changes_requested, or rejected.' }, 400, request, env);
        }
        const note = String(body.data.reviewNote ?? body.data.note ?? '').trim().slice(0, 500);
        const now = new Date().toISOString();
        let acceptanceActionId: string | null = null;
        const rewardEvents: Array<{ eventId: string; userId: string; status: RewardEventOutcome['status'] }> = [];
        if (decision === 'accepted') {
          acceptanceActionId = `nacc-${crypto.randomUUID()}`;
          const prep = await prepareRewardEvent(env.DB, {
            userId: sub.user_id,
            policyKey: 'nysor_contribution',
            requestedAmount: computeNysorQuestDp(sub.difficulty),
            sourceSystem: 'nysor',
            sourceEventId: sub.id,
            idempotencyKey: `dp-nysor:${sub.id}`,
            description: `Accepted Nysor quest: ${sub.title}`,
            metadata: { questId: sub.quest_id, specialization: sub.specialization, difficulty: sub.difficulty, progressionXp: Number(sub.reward_points) },
            actorUserId: user.id,
            actorService: 'nysor_quest_review',
            acceptanceActionId,
          });
          if (!prep.ok) {
            return jsonResponse({ error: prep.error, code: prep.code }, prep.status, request, env, { noStore: true });
          }

          // Single atomic D1 batch: transition submission to 'accepted' with unique
          // acceptance_action_id, insert dp_reward_events outbox row conditional on
          // that exact acceptance_action_id, AND insert the audit record conditionally
          // on the same acceptance_action_id. Any error rolls back all three writes.
          const guard = {
            sql: `EXISTS (SELECT 1 FROM nysor_quest_submissions WHERE id = ? AND acceptance_action_id = ?)`,
            params: [sub.id, acceptanceActionId],
          };
          const auditDetail = (note || sub.id).slice(0, 400);
          const batchResults = await env.DB.batch([
            env.DB.prepare(
              `UPDATE nysor_quest_submissions
               SET status = 'accepted', reviewer_user_id = ?, review_note = ?, reviewed_at = ?, acceptance_action_id = ?
               WHERE id = ? AND status != 'accepted'`,
            ).bind(user.id, note, now, acceptanceActionId, sub.id),
            buildInsertRewardEventStatement(env.DB, prep.event, { guard }),
            env.DB.prepare(
              `INSERT INTO nysor_lobby_audit_events (id, actor_user_id, actor_label, action, target_type, target_id, detail, created_at)
               SELECT ?, ?, ?, ?, ?, ?, ?, ?
               WHERE ${guard.sql}`,
            ).bind(
              `nla-${crypto.randomUUID()}`,
              user.id,
              actorLabel,
              `nysor.submission.${decision}`,
              'nysor_quest',
              sub.quest_id,
              auditDetail,
              now,
              ...guard.params,
            ),
          ]);
          if (Number(batchResults[0]?.meta?.changes ?? 0) === 0) {
            return jsonResponse(
              { error: 'This Nysor quest submission has already been accepted.' },
              409,
              request,
              env,
              { noStore: true },
            );
          }

          // Post-commit outbox processing: acceptance, durable pending reward event,
          // and audit record are already committed atomically.
          try {
            const outcome = await processRewardEventById(env.DB, prep.event.eventId, prep.event.awardInput);
            rewardEvents.push({ eventId: prep.event.eventId, userId: prep.event.userId, status: outcome.status });
          } catch {
            rewardEvents.push({ eventId: prep.event.eventId, userId: prep.event.userId, status: 'pending' });
          }
        } else {
          const updateRes = await env.DB.prepare(
            `UPDATE nysor_quest_submissions
             SET status = ?, reviewer_user_id = ?, review_note = ?, reviewed_at = ?
             WHERE id = ? AND status != 'accepted'`,
          )
            .bind(decision, user.id, note, now, sub.id)
            .run();
          if (Number(updateRes.meta?.changes ?? 0) === 0) {
            return jsonResponse(
              { error: 'This Nysor quest submission has already been accepted and cannot be overwritten.' },
              409,
              request,
              env,
              { noStore: true },
            );
          }
          await appendAuditEvent(env, { id: user.id, label: actorLabel }, `nysor.submission.${decision}`, 'nysor_quest', sub.quest_id, note || sub.id);
        }
        const pointsAwarded = decision === 'accepted' ? Number(sub.reward_points) : 0;
        return jsonResponse(
          { status: decision, acceptanceActionId, awardedPoints: pointsAwarded, pointsAwarded, rewardEvents },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      // Discussion post creation (rank-gated per room)
      const roomPostMatch = pathname.match(/^\/api\/nysor\/lobby\/rooms\/([^/]+)\/posts$/);
      if (roomPostMatch && method === 'POST') {
        const roomId = decodeURIComponent(roomPostMatch[1]) as NysorRoomId;
        const room = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === roomId);
        if (!room) return jsonResponse({ error: 'Unknown discussion room.' }, 404, request, env);
        const { computed } = await computeUserRankFromDb(env, user.id);
        const perm = canPostInRoom(room, computed.rank.id, role);
        if (!perm.ok) return jsonResponse({ error: perm.reason }, 403, request, env);
        const body = await readJsonBody<{
          title?: string;
          body?: string;
          specialization?: NysorSpecializationId | null;
          linkedQuestId?: string | null;
          postKind?: string;
        }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const title = String(body.data.title ?? '').trim();
        const postBody = String(body.data.body ?? '').trim();
        if (title.length < 4 || postBody.length < 10) {
          return jsonResponse({ error: 'Provide a title (4+ chars) and body (10+ chars).' }, 400, request, env);
        }
        const rawPostKind = String(body.data.postKind ?? 'discussion');
        const postKind = ['discussion', 'help_request', 'rfc', 'experiment', 'mentorship'].includes(rawPostKind)
          ? rawPostKind
          : 'discussion';
        const id = `ndp-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO nysor_discussion_posts (id, room_id, author_user_id, author_rank_snapshot, specialization, linked_quest_id, post_kind, title, body, is_sample, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
          .bind(id, roomId, user.id, computed.rank.id, body.data.specialization ?? null, body.data.linkedQuestId ?? null, postKind, title.slice(0, 140), postBody.slice(0, 2500), now)
          .run();
        await appendAuditEvent(env, { id: user.id, label: actorLabel }, 'nysor.discussion.posted', 'nysor_post', id, `${roomId} · ${postKind}`);
        return jsonResponse({ id, roomId, postKind, createdAt: now }, 201, request, env, { noStore: true });
      }

      // Replies on discussion posts
      const replyMatch = pathname.match(/^\/api\/nysor\/lobby\/posts\/([^/]+)\/replies$/);
      if (replyMatch && method === 'POST') {
        const postId = decodeURIComponent(replyMatch[1]);
        const post = await env.DB.prepare('SELECT id, room_id FROM nysor_discussion_posts WHERE id = ?').bind(postId).first<{ id: string; room_id: NysorRoomId }>();
        if (!post) return jsonResponse({ error: 'Discussion post not found.' }, 404, request, env);
        const room = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === post.room_id);
        const { computed } = await computeUserRankFromDb(env, user.id);
        if (room && !canReadRoom(room, computed.rank.id, role)) {
          return jsonResponse({ error: 'You do not have access to this room.' }, 403, request, env);
        }
        const body = await readJsonBody<{ body?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const replyBody = String(body.data.body ?? '').trim();
        if (replyBody.length < 3) return jsonResponse({ error: 'Reply must be at least 3 characters.' }, 400, request, env);
        const id = `ndr-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO nysor_discussion_replies (id, post_id, author_user_id, author_rank_snapshot, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
          .bind(id, postId, user.id, computed.rank.id, replyBody.slice(0, 1500), now)
          .run();
        await appendAuditEvent(env, { id: user.id, label: actorLabel }, 'nysor.discussion.replied', 'nysor_post', postId, id);
        return jsonResponse({ id, postId, createdAt: now }, 201, request, env, { noStore: true });
      }

      return migrationPendingResponse(
        request,
        env,
        'Nysor Ranked Contributor Lobby',
        isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
      );
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return migrationPendingResponse(
          request,
          env,
          'Nysor Ranked Contributor Lobby',
          isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
        );
      }
      if (isUniqueConstraintError(err)) {
        return jsonResponse({ error: 'Duplicate claim or progression reward blocked.' }, 409, request, env);
      }
      throw err;
    }
  }

  // Public reads (quests, rooms, posts, audit)
  if (!env.DB) {
    return migrationPendingResponse(
      request,
      env,
      'Nysor Ranked Contributor Lobby',
      isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
    );
  }
  try {
    const url = new URL(request.url);
    const viewer = getOptionalUser ? await getOptionalUser().catch(() => null) : null;
    if (pathname === '/api/nysor/lobby/quests' && method === 'GET') {
      const spec = (url.searchParams.get('specialization') ?? 'all').trim();
      const diff = (url.searchParams.get('difficulty') ?? 'all').trim();
      const clauses: string[] = ['1 = 1'];
      const binds: unknown[] = [];
      if (spec !== 'all') {
        clauses.push('q.specialization = ?');
        binds.push(spec);
      }
      if (diff !== 'all') {
        clauses.push('q.difficulty = ?');
        binds.push(diff);
      }
      const rows = await env.DB.prepare(
        `SELECT q.*, u.display_name AS author_display_name, u.username AS author_username,
                p.slug AS parent_slug, p.title AS parent_title
         FROM nysor_quests q
         LEFT JOIN users u ON u.id = q.created_by_user_id
         LEFT JOIN nysor_quests p ON p.id = q.parent_quest_id
         WHERE ${clauses.join(' AND ')} ORDER BY q.created_at DESC LIMIT 80`,
      )
        .bind(...binds)
        .all<QuestRow & { author_display_name?: string | null; author_username?: string | null; parent_slug?: string | null; parent_title?: string | null }>();
      const quests = rows.results ?? [];
      const questIds = quests.map((quest) => quest.id);
      const questPlaceholders = questIds.map(() => '?').join(', ');
      const hasQuests = questIds.length > 0;
      const [claimCounts, childStats, subCounts, authorRanks, viewerClaimsRes, viewerSubsRes] = await Promise.all([
        hasQuests
          ? env.DB.prepare(
              `SELECT quest_id, COUNT(*) AS cnt FROM nysor_quest_claims
               WHERE quest_id IN (${questPlaceholders}) GROUP BY quest_id`,
            ).bind(...questIds).all<{ quest_id: string; cnt: number }>().catch(() => ({ results: [] }))
          : Promise.resolve({ results: [] as Array<{ quest_id: string; cnt: number }> }),
        hasQuests
          ? env.DB.prepare(
              `SELECT q.parent_quest_id, COUNT(*) AS total,
                      COUNT(DISTINCT CASE WHEN s.status = 'accepted' THEN q.id END) AS completed
               FROM nysor_quests q
               LEFT JOIN nysor_quest_submissions s ON s.quest_id = q.id
               WHERE q.parent_quest_id IN (${questPlaceholders})
               GROUP BY q.parent_quest_id`,
            ).bind(...questIds).all<{ parent_quest_id: string; total: number; completed: number }>().catch(() => ({ results: [] }))
          : Promise.resolve({ results: [] as Array<{ parent_quest_id: string; total: number; completed: number }> }),
        hasQuests
          ? env.DB.prepare(
              `SELECT quest_id, COUNT(*) AS cnt FROM nysor_quest_submissions
               WHERE quest_id IN (${questPlaceholders}) GROUP BY quest_id`,
            ).bind(...questIds).all<{ quest_id: string; cnt: number }>().catch(() => ({ results: [] }))
          : Promise.resolve({ results: [] as Array<{ quest_id: string; cnt: number }> }),
        resolveRankMapForUsers(env, quests.map((quest) => quest.created_by_user_id)),
        viewer && hasQuests
          ? env.DB.prepare(
              `SELECT quest_id FROM nysor_quest_claims
               WHERE user_id = ? AND quest_id IN (${questPlaceholders})`,
            ).bind(viewer.id, ...questIds).all<{ quest_id: string }>().catch(() => ({ results: [] }))
          : Promise.resolve({ results: [] as Array<{ quest_id: string }> }),
        viewer && hasQuests
          ? env.DB.prepare(
              `SELECT quest_id, status, created_at FROM nysor_quest_submissions
               WHERE user_id = ? AND quest_id IN (${questPlaceholders})
               ORDER BY created_at DESC`,
            ).bind(viewer.id, ...questIds).all<{ quest_id: string; status: NysorSubmissionStatus; created_at: string }>().catch(() => ({ results: [] }))
          : Promise.resolve({ results: [] as Array<{ quest_id: string; status: NysorSubmissionStatus; created_at: string }> }),
      ]);
      const claimsMap = new Map((claimCounts.results ?? []).map((r) => [r.quest_id, Number(r.cnt)]));
      const childMap = new Map((childStats.results ?? []).map((r) => [r.parent_quest_id, { total: Number(r.total), completed: Number(r.completed) }]));
      const subCountMap = new Map((subCounts.results ?? []).map((r) => [r.quest_id, Number(r.cnt)]));
      const viewerClaimedSet = new Set((viewerClaimsRes.results ?? []).map((r) => r.quest_id));
      const viewerSubMap = new Map<string, NysorSubmissionStatus>();
      for (const s of viewerSubsRes.results ?? []) {
        if (!viewerSubMap.has(s.quest_id)) viewerSubMap.set(s.quest_id, s.status);
      }
      return jsonResponse(
        {
          repoSnapshot: NYSOR_REPO_SNAPSHOT,
          quests: quests.map((q) => {
            const c = childMap.get(q.id);
            return mapQuestRow(q, {
              claimsCount: claimsMap.get(q.id) ?? 0,
              childrenTotal: c?.total ?? 0,
              childrenCompleted: c?.completed ?? 0,
              parentSlug: q.parent_slug ?? null,
              parentTitle: q.parent_title ?? null,
              createdByName: q.author_display_name || q.author_username || 'Contributor',
              createdByRank: authorRanks.get(q.created_by_user_id) ?? 'recruit',
              viewerClaimed: viewerClaimedSet.has(q.id),
              viewerSubmissionStatus: viewerSubMap.get(q.id) ?? null,
              submissionCount: subCountMap.get(q.id) ?? 0,
            });
          }),
        },
        200,
        request,
        env,
      );
    }

    const detailMatch = pathname.match(/^\/api\/nysor\/lobby\/quests\/([^/]+)$/);
    if (detailMatch && method === 'GET') {
      const slug = decodeURIComponent(detailMatch[1]).toLowerCase();
      const row = await env.DB.prepare(
        `SELECT q.*, u.display_name AS author_display_name, u.username AS author_username
         FROM nysor_quests q
         LEFT JOIN users u ON u.id = q.created_by_user_id
         WHERE q.slug = ?`,
      )
        .bind(slug)
        .first<QuestRow & { author_display_name?: string | null; author_username?: string | null }>();
      if (!row) return jsonResponse({ error: 'Quest not found.' }, 404, request, env);
      const viewerRole = viewer ? toRole(viewer) : 'user';
      const viewerRankInfo = viewer ? await computeUserRankFromDb(env, viewer.id).catch(() => null) : null;
      const viewerRank = viewerRankInfo?.computed ?? null;
      const isMod = viewerRole === 'admin' || viewerRole === 'moderator';
      const viewerSpecLevel = viewerRank
        ? (viewerRank.specializations.find((s) => s.id === row.specialization)?.level ?? 0)
        : 0;
      const viewerCanReviewAny = Boolean(
        viewer &&
          (isMod ||
            viewerRank?.rank.id === 'steward' ||
            (row.review_tier !== 'maintainer' &&
              viewerRank &&
              NYSOR_RANK_BY_ID[viewerRank.rank.id].order >= NYSOR_RANK_BY_ID.specialist.order &&
              viewerSpecLevel >= 2)),
      );

      const [parentRow, childrenRes, claimsRes, subsRes, linkedPostsRes, auditRes, authorRanks] = await Promise.all([
        row.parent_quest_id
          ? env.DB.prepare('SELECT id, slug, title FROM nysor_quests WHERE id = ?')
              .bind(row.parent_quest_id)
              .first<{ id: string; slug: string; title: string }>()
          : Promise.resolve(null),
        env.DB.prepare(
          `SELECT q.*, u.display_name AS author_display_name, u.username AS author_username
           FROM nysor_quests q LEFT JOIN users u ON u.id = q.created_by_user_id
           WHERE q.parent_quest_id = ? ORDER BY q.created_at ASC`,
        )
          .bind(row.id)
          .all<QuestRow & { author_display_name?: string | null; author_username?: string | null }>(),
        env.DB.prepare(
          `SELECT c.user_id, c.note, c.claimed_at, u.username, u.display_name
           FROM nysor_quest_claims c JOIN users u ON u.id = c.user_id WHERE c.quest_id = ?`,
        )
          .bind(row.id)
          .all<{ user_id: string; note: string; claimed_at: string; username: string; display_name: string }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT s.*, u.username, u.display_name, ru.username AS reviewer_username
           FROM nysor_quest_submissions s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN users ru ON ru.id = s.reviewer_user_id
           WHERE s.quest_id = ? ORDER BY s.created_at DESC`,
        )
          .bind(row.id)
          .all<{
            id: string;
            user_id: string;
            summary: string;
            evidence_url: string;
            status: NysorSubmissionStatus;
            review_note: string;
            revision_of_submission_id?: string | null;
            github_verification_json?: string | null;
            created_at: string;
            username: string;
            display_name: string;
            reviewer_username?: string | null;
          }>(),
        env.DB.prepare(
          `SELECT p.id, p.room_id, p.post_kind, p.title, p.author_rank_snapshot, u.display_name AS author_display_name,
                  (SELECT COUNT(*) FROM nysor_discussion_replies r WHERE r.post_id = p.id) AS reply_count
           FROM nysor_discussion_posts p
           JOIN users u ON u.id = p.author_user_id
           WHERE p.linked_quest_id = ? AND p.room_id != 'steward-notes'
           ORDER BY p.created_at DESC LIMIT 20`,
        )
          .bind(row.id)
          .all<{
            id: string;
            room_id: NysorRoomId;
            post_kind: string;
            title: string;
            author_rank_snapshot: NysorRankId;
            author_display_name: string;
            reply_count: number;
          }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare('SELECT * FROM nysor_lobby_audit_events WHERE target_id = ? ORDER BY created_at DESC LIMIT 30')
          .bind(row.id)
          .all<{ id: string; actor_label: string; action: string; target_type: string; target_id: string; detail: string; created_at: string }>()
          .catch(() => ({ results: [] })),
        resolveRankMapForUsers(env, [row.created_by_user_id]),
      ]);
      const children = childrenRes.results ?? [];
      const acceptedChildIds = new Set<string>();
      const acceptedCountByChild = new Map<string, number>();
      const childClaimCounts = new Map<string, number>();
      if (children.length > 0) {
        const [ac, cc] = await Promise.all([
          env.DB.prepare(
            `SELECT q.id, COUNT(s.id) AS cnt
             FROM nysor_quests q
             JOIN nysor_quest_submissions s ON s.quest_id = q.id AND s.status = 'accepted'
             WHERE q.parent_quest_id = ?
             GROUP BY q.id`,
          )
            .bind(row.id)
            .all<{ id: string; cnt: number }>(),
          env.DB.prepare(
            `SELECT q.id, COUNT(c.user_id) AS cnt
             FROM nysor_quests q
             JOIN nysor_quest_claims c ON c.quest_id = q.id
             WHERE q.parent_quest_id = ?
             GROUP BY q.id`,
          )
            .bind(row.id)
            .all<{ id: string; cnt: number }>()
            .catch(() => ({ results: [] })),
        ]);
        for (const r of ac.results ?? []) {
          acceptedChildIds.add(r.id);
          acceptedCountByChild.set(r.id, Number(r.cnt));
        }
        for (const r of cc.results ?? []) {
          childClaimCounts.set(r.id, Number(r.cnt));
        }
      }
      const claims = claimsRes.results ?? [];
      const visibleSubmissions = (subsRes.results ?? [])
        .filter((s) => viewerCanReviewAny || (viewer && s.user_id === viewer.id))
        .map((s) => ({
          id: s.id,
          userId: s.user_id,
          username: s.username,
          displayName: s.display_name,
          summary: s.summary,
          evidenceUrl: s.evidence_url,
          revisionOfSubmissionId: s.revision_of_submission_id ?? null,
          githubVerification: safeJsonParse<Record<string, unknown> | null>(s.github_verification_json ?? null, null),
          status: s.status,
          reviewerUsername: s.reviewer_username ?? null,
          reviewNote: s.review_note,
          createdAt: s.created_at,
          viewerCanReview:
            viewer && viewerRank
              ? canReviewNysorSubmission({
                  reviewerUserId: viewer.id,
                  submitterUserId: s.user_id,
                  questCreatorUserId: row.created_by_user_id,
                  reviewerRank: viewerRank.rank.id,
                  reviewerSpecLevel: viewerSpecLevel,
                  reviewerPlatformRole: viewerRole,
                  reviewTier: row.review_tier,
                  currentStatus: s.status,
                })
              : { ok: false, reason: 'Sign in to review.' },
        }));

      const viewerClaimed = Boolean(viewer && claims.some((c) => c.user_id === viewer.id));
      return jsonResponse(
        {
          quest: mapQuestRow(row, {
            claimsCount: claims.length,
            childrenTotal: children.length,
            childrenCompleted: acceptedChildIds.size,
            parentSlug: parentRow?.slug ?? null,
            parentTitle: parentRow?.title ?? null,
            createdByName: row.author_display_name || row.author_username || 'Contributor',
            createdByRank: authorRanks.get(row.created_by_user_id) ?? 'recruit',
            viewerClaimed,
            submissionCount: (subsRes.results ?? []).length,
          }),
          parent: parentRow ? { id: parentRow.id, slug: parentRow.slug, title: parentRow.title } : null,
          children: children.map((c) =>
            mapQuestRow(c, {
              claimsCount: childClaimCounts.get(c.id) ?? 0,
              createdByName: c.author_display_name || c.author_username || 'Contributor',
              createdByRank: authorRanks.get(c.created_by_user_id) ?? 'recruit',
              acceptedCount: acceptedCountByChild.get(c.id) ?? 0,
            }),
          ),
          claims: claims.map((c) => ({
            userId: c.user_id,
            username: c.username,
            displayName: c.display_name,
            note: c.note,
            claimedAt: c.claimed_at,
          })),
          submissions: visibleSubmissions,
          linkedDiscussions: (linkedPostsRes.results ?? []).map((p) => ({
            id: p.id,
            roomId: p.room_id,
            postKind: p.post_kind,
            title: p.title,
            authorDisplayName: p.author_display_name,
            authorRankSnapshot: p.author_rank_snapshot,
            replyCount: Number(p.reply_count ?? 0),
          })),
          auditTrail: (auditRes.results ?? []).map((a) => ({
            id: a.id,
            actorLabel: a.actor_label,
            action: a.action,
            targetType: a.target_type,
            targetId: a.target_id,
            detail: a.detail,
            createdAt: a.created_at,
          })),
          viewerClaimed,
          viewerCanDecompose: Boolean(viewer && viewerRank && canDecomposeObjective(viewerRank.rank.id, viewerRole)),
          viewerCanClose: Boolean(
            viewer && (isMod || viewerRank?.rank.id === 'steward' || viewer.id === row.created_by_user_id),
          ),
        },
        200,
        request,
        env,
      );
    }

    if (pathname === '/api/nysor/lobby/rooms' && method === 'GET') {
      const viewerRole = viewer ? toRole(viewer) : 'user';
      const viewerRankInfo = viewer ? await computeUserRankFromDb(env, viewer.id).catch(() => null) : null;
      const viewerRankId: NysorRankId = viewerRankInfo?.computed.rank.id ?? 'recruit';
      const postCounts = await env.DB.prepare('SELECT room_id, COUNT(*) AS cnt FROM nysor_discussion_posts GROUP BY room_id')
        .all<{ room_id: string; cnt: number }>()
        .catch(() => ({ results: [] }));
      const countMap = new Map((postCounts.results ?? []).map((r) => [r.room_id, Number(r.cnt)]));
      return jsonResponse(
        {
          rooms: NYSOR_DISCUSSION_ROOMS.map((room) => ({
            ...room,
            postCount: countMap.get(room.id) ?? 0,
            viewerCanRead: canReadRoom(room, viewerRankId, viewerRole),
            viewerCanPost: viewer
              ? canPostInRoom(room, viewerRankId, viewerRole)
              : { ok: false, reason: 'Sign in to join discussions.' },
          })),
        },
        200,
        request,
        env,
      );
    }

    const postsMatch = pathname.match(/^\/api\/nysor\/lobby\/rooms\/([^/]+)\/posts$/);
    if (postsMatch && method === 'GET') {
      const roomId = decodeURIComponent(postsMatch[1]) as NysorRoomId;
      const room = NYSOR_DISCUSSION_ROOMS.find((r) => r.id === roomId);
      if (!room) return jsonResponse({ error: 'Unknown discussion room.' }, 404, request, env);
      const effectiveViewer = stewardAuthedUser ?? viewer;
      const viewerRole = effectiveViewer ? toRole(effectiveViewer) : 'user';
      const viewerRankInfo = effectiveViewer ? await computeUserRankFromDb(env, effectiveViewer.id).catch(() => null) : null;
      const viewerRankId: NysorRankId = viewerRankInfo?.computed.rank.id ?? 'recruit';
      if (!canReadRoom(room, viewerRankId, viewerRole)) {
        return jsonResponse(
          { error: `${room.label} is restricted to Principal, Steward, or platform moderator/admin roles.` },
          403,
          request,
          env,
          { noStore: true },
        );
      }
      const kind = (url.searchParams.get('kind') ?? 'all').trim();
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const clauses: string[] = ['p.room_id = ?'];
      const binds: unknown[] = [roomId];
      if (kind !== 'all') {
        clauses.push('p.post_kind = ?');
        binds.push(kind);
      }
      if (q) {
        clauses.push('(LOWER(p.title) LIKE ? OR LOWER(p.body) LIKE ?)');
        binds.push(`%${q}%`, `%${q}%`);
      }
      const rows = await env.DB.prepare(
        `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                lq.slug AS linked_quest_slug, lq.title AS linked_quest_title
         FROM nysor_discussion_posts p
         JOIN users u ON u.id = p.author_user_id
         LEFT JOIN nysor_quests lq ON lq.id = p.linked_quest_id
         WHERE ${clauses.join(' AND ')} ORDER BY p.created_at DESC LIMIT 60`,
      )
        .bind(...binds)
        .all<{
          id: string;
          room_id: string;
          author_rank_snapshot: string;
          specialization: string | null;
          linked_quest_id: string | null;
          linked_quest_slug?: string | null;
          linked_quest_title?: string | null;
          post_kind: string;
          title: string;
          body: string;
          is_sample?: number;
          created_at: string;
          author_username: string;
          author_display_name: string;
        }>();
      const posts = rows.results ?? [];
      const repliesByPost = new Map<
        string,
        Array<{
          id: string;
          body: string;
          authorUsername: string;
          authorDisplayName: string;
          authorRank: string;
          authorRankSnapshot: string;
          createdAt: string;
        }>
      >();
      if (posts.length > 0) {
        const placeholders = posts.map(() => '?').join(', ');
        const repRows = await env.DB.prepare(
          `SELECT r.id, r.post_id, r.body, r.author_rank_snapshot, r.created_at,
                  u.username AS author_username, u.display_name AS author_display_name
           FROM nysor_discussion_replies r JOIN users u ON u.id = r.author_user_id
           WHERE r.post_id IN (${placeholders})
           ORDER BY r.created_at ASC`,
        )
          .bind(...posts.map((p) => p.id))
          .all<{
            id: string;
            post_id: string;
            body: string;
            author_rank_snapshot: string;
            created_at: string;
            author_username: string;
            author_display_name: string;
          }>()
          .catch(() => ({ results: [] }));
        for (const rep of repRows.results ?? []) {
          const list = repliesByPost.get(rep.post_id) ?? [];
          list.push({
            id: rep.id,
            body: rep.body,
            authorUsername: rep.author_username,
            authorDisplayName: rep.author_display_name || rep.author_username,
            authorRank: rep.author_rank_snapshot,
            authorRankSnapshot: rep.author_rank_snapshot,
            createdAt: rep.created_at,
          });
          repliesByPost.set(rep.post_id, list);
        }
      }
      return jsonResponse(
        {
          room,
          viewerCanPost: effectiveViewer
            ? canPostInRoom(room, viewerRankId, viewerRole)
            : { ok: false, reason: 'Sign in to post in this room.' },
          posts: posts.map((p) => ({
            id: p.id,
            roomId: p.room_id,
            authorUsername: p.author_username,
            authorDisplayName: p.author_display_name || p.author_username,
            authorRank: p.author_rank_snapshot,
            authorRankSnapshot: p.author_rank_snapshot,
            specialization: p.specialization,
            linkedQuestId: p.linked_quest_id,
            linkedQuestSlug: p.linked_quest_slug ?? null,
            linkedQuestTitle: p.linked_quest_title ?? null,
            postKind: p.post_kind,
            title: p.title,
            body: p.body,
            isSample: Boolean(p.is_sample),
            createdAt: p.created_at,
            replies: repliesByPost.get(p.id) ?? [],
          })),
        },
        200,
        request,
        env,
      );
    }

    if (pathname === '/api/nysor/lobby/roster' && method === 'GET') {
      const [progRes, ranksRes, reviewsRes, usersRes] = await Promise.all([
        env.DB.prepare(
          `SELECT s.id AS submission_id, s.user_id, s.quest_id, q.title, q.specialization,
                  q.difficulty, q.reward_points, s.reviewed_at, s.created_at
           FROM nysor_quest_submissions s
           JOIN nysor_quests q ON q.id = s.quest_id
           WHERE s.status = 'accepted'
           ORDER BY COALESCE(s.reviewed_at, s.created_at) DESC`,
        ).all<DerivedNysorRow>(),
        env.DB.prepare('SELECT user_id, appointed_rank FROM nysor_contributor_ranks').all<{ user_id: string; appointed_rank: NysorRankId | null }>().catch(() => ({ results: [] })),
        env.DB.prepare("SELECT reviewer_user_id, COUNT(*) AS cnt FROM nysor_quest_submissions WHERE status = 'accepted' AND reviewer_user_id IS NOT NULL GROUP BY reviewer_user_id")
          .all<{ reviewer_user_id: string; cnt: number }>().catch(() => ({ results: [] })),
        env.DB.prepare('SELECT id, username, display_name FROM users WHERE deactivated_at IS NULL').all<{ id: string; username: string; display_name: string }>(),
      ]);
      const progByUser = new Map<string, NysorProgressionEntry[]>();
      const userIds = new Set<string>();
      for (const r of progRes.results ?? []) {
        userIds.add(r.user_id);
        const list = progByUser.get(r.user_id) ?? [];
        list.push(mapDerivedNysorRow(r));
        progByUser.set(r.user_id, list);
      }
      const appointedByUser = new Map<string, NysorRankId | null>();
      for (const r of ranksRes.results ?? []) {
        userIds.add(r.user_id);
        appointedByUser.set(r.user_id, r.appointed_rank);
      }
      const reviewsByUser = new Map((reviewsRes.results ?? []).map((r) => [r.reviewer_user_id, Number(r.cnt)]));
      const userMap = new Map((usersRes.results ?? []).map((u) => [u.id, u]));
      const roster = Array.from(userIds)
        .map((uid) => {
          const u = userMap.get(uid);
          const computed = computeContributorRank({
            entries: progByUser.get(uid) ?? [],
            verifiedReviewsCount: reviewsByUser.get(uid) ?? 0,
            appointedRank: appointedByUser.get(uid) ?? null,
          });
          const topSpecs = [...computed.specializations]
            .filter((s) => s.points > 0)
            .sort((a, b) => b.points - a.points)
            .slice(0, 2);
          return {
            userId: uid,
            username: u?.username ?? uid,
            displayName: u?.display_name ?? 'Contributor',
            rank: computed.rank.id,
            rankLabel: computed.rank.label,
            rankOrder: computed.rank.order,
            isMaintainerAppointed: computed.isMaintainerAppointed,
            acceptedQuests: computed.acceptedQuests,
            topSpecializations: topSpecs.map((s) => ({
              id: s.id,
              shortLabel: s.shortLabel,
              level: s.level,
              levelLabel: s.levelLabel,
            })),
            isSample: false,
          };
        })
        .sort((a, b) => b.rankOrder - a.rankOrder || b.acceptedQuests - a.acceptedQuests);
      return jsonResponse(
        {
          roster,
          note: 'Contributor lobby highlights demonstrated skills and mentorship readiness — not vanity rankings.',
        },
        200,
        request,
        env,
      );
    }

    if (pathname === '/api/nysor/lobby/audit' && method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT id, actor_label, action, target_type, target_id, detail, created_at FROM nysor_lobby_audit_events ORDER BY created_at DESC LIMIT 80',
      ).all<{ id: string; actor_label: string; action: string; target_type: string; target_id: string; detail: string; created_at: string }>();
      return jsonResponse(
        {
          events: (rows.results ?? []).map((e) => ({
            id: e.id,
            actorLabel: e.actor_label,
            action: e.action,
            targetType: e.target_type,
            targetId: e.target_id,
            detail: e.detail,
            createdAt: e.created_at,
          })),
        },
        200,
        request,
        env,
      );
    }

    return migrationPendingResponse(
      request,
      env,
      'Nysor Ranked Contributor Lobby',
      isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
    );
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return migrationPendingResponse(
        request,
        env,
        'Nysor Ranked Contributor Lobby',
        isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
      );
    }
    throw err;
  }
}
