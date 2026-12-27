/**
 * Cloudflare Workers + D1 handler for the Draftwork Challenges System.
 * Backed by additive migration 0021_draftwork_ecosystem.sql.
 *
 * Covers: creation, discovery & filtering, lifecycle transitions, community stars,
 * multi-revision submissions (blocking creators from solving their own challenges),
 * reviews/questions/revision requests, multi-winner/partial awards with documented
 * team reward splits into the immutable `reputation_ledger`, and achievement triggers.
 */
import {
  CHALLENGE_CATEGORIES,
  CHALLENGE_DIFFICULTIES,
  canCreatorSubmitToChallenge,
  canTransitionChallengeStatus,
  normalizeSkillTokens,
  slugifyEcosystemTitle,
  validateRewardAllocation,
  type ChallengeStatus,
  type RewardAllocationInput,
} from '../../src/lib/ecosystemPlatform.ts';
import { isMissingSchemaError, isUniqueConstraintError } from './d1Compat.ts';
import { tryAwardDpNonFatal } from './dpService.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import {
  type OptionalUserFn,
  type RequireAuthFn,
  appendReputationEntry,
  clampInt,
  createEcosystemNotification,
  generateUniqueSlug,
  isAdminOrMod,
  maybeAwardAchievement,
  parseJsonStringArray,
  pendingEcosystem,
  safeDecode,
  sanitizeHttpUrl,
  writeEcosystemAudit,
} from './ecosystemShared.ts';
import type { Env } from './types.ts';

const VALID_CATEGORIES = new Set<string>(CHALLENGE_CATEGORIES.map((c) => c.id));
const VALID_DIFFICULTIES = new Set<string>(CHALLENGE_DIFFICULTIES.map((d) => d.id));
const VALID_MODES = new Set(['individual', 'team', 'both']);
const VALID_VISIBILITIES = new Set(['public', 'private']);
const VALID_STATUSES = new Set<ChallengeStatus>([
  'draft',
  'open',
  'in_progress',
  'review',
  'completed',
  'cancelled',
  'expired',
  'disputed',
]);

function mapChallengeRow(row: Record<string, unknown>, viewerStarred = false) {
  return {
    id: String(row.id),
    slug: String(row.slug),
    creatorUserId: String(row.creator_user_id),
    creatorUsername: row.creator_username ? String(row.creator_username) : null,
    creatorDisplayName: row.creator_display_name ? String(row.creator_display_name) : null,
    guildId: row.guild_id ? String(row.guild_id) : null,
    guildName: row.guild_name ? String(row.guild_name) : null,
    guildSlug: row.guild_slug ? String(row.guild_slug) : null,
    title: String(row.title),
    summary: String(row.summary ?? ''),
    description: String(row.description ?? ''),
    category: String(row.category),
    difficulty: String(row.difficulty),
    skills: parseJsonStringArray(row.skills_json),
    expectedOutcome: String(row.expected_outcome ?? ''),
    acceptanceCriteria: String(row.acceptance_criteria ?? ''),
    referenceLinks: parseJsonStringArray(row.reference_links_json),
    attachments: parseJsonStringArray(row.attachments_json),
    githubRepoUrl: row.github_repo_url ? String(row.github_repo_url) : null,
    githubIssueUrl: row.github_issue_url ? String(row.github_issue_url) : null,
    deadlineAt: row.deadline_at ? String(row.deadline_at) : null,
    rewardPoints: Number(row.reward_points ?? 0),
    financialRewardNote: String(row.financial_reward_note ?? ''),
    participationMode: String(row.participation_mode ?? 'individual'),
    visibility: String(row.visibility ?? 'public'),
    status: String(row.status ?? 'draft'),
    starsCount: Number(row.stars_count ?? 0),
    submissionsCount: Number(row.submissions_count ?? 0),
    viewerStarred,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSubmissionRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    challengeId: String(row.challenge_id),
    submitterUserId: String(row.submitter_user_id),
    submitterUsername: row.submitter_username ? String(row.submitter_username) : null,
    submitterDisplayName: row.submitter_display_name ? String(row.submitter_display_name) : null,
    guildId: row.guild_id ? String(row.guild_id) : null,
    guildName: row.guild_name ? String(row.guild_name) : null,
    squadId: row.squad_id ? String(row.squad_id) : null,
    squadName: row.squad_name ? String(row.squad_name) : null,
    revisionNumber: Number(row.revision_number ?? 1),
    title: String(row.title),
    summary: String(row.summary ?? ''),
    githubRepoUrl: row.github_repo_url ? String(row.github_repo_url) : null,
    githubPrUrl: row.github_pr_url ? String(row.github_pr_url) : null,
    demoUrl: row.demo_url ? String(row.demo_url) : null,
    docsUrl: row.docs_url ? String(row.docs_url) : null,
    videoUrl: row.video_url ? String(row.video_url) : null,
    attachments: parseJsonStringArray(row.attachments_json),
    contributorUsernames: parseJsonStringArray(row.contributor_usernames_json),
    githubVerified: Boolean(row.github_verified),
    githubEvidenceNote: String(row.github_evidence_note ?? ''),
    status: String(row.status),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

async function resolveChallengeBySlugOrId(db: Env['DB'], slugOrId: string) {
  return db
    .prepare(
      `SELECT c.*, u.username AS creator_username, u.display_name AS creator_display_name,
              g.name AS guild_name, g.slug AS guild_slug
       FROM challenges c
       JOIN users u ON u.id = c.creator_user_id
       LEFT JOIN guilds g ON g.id = c.guild_id
       WHERE c.slug = ? OR c.id = ?
       LIMIT 1`,
    )
    .bind(slugOrId, slugOrId)
    .first<Record<string, unknown>>();
}

async function canViewPrivateChallenge(db: Env['DB'], challenge: Record<string, unknown>, viewerId: string | null, isPrivileged: boolean): Promise<boolean> {
  if (challenge.visibility === 'public') return true;
  if (!viewerId) return false;
  if (isPrivileged || challenge.creator_user_id === viewerId) return true;
  if (challenge.guild_id) {
    const gm = await db
      .prepare("SELECT id FROM guild_members WHERE guild_id = ? AND user_id = ? AND status = 'active' LIMIT 1")
      .bind(challenge.guild_id, viewerId)
      .first();
    if (gm) return true;
  }
  return false;
}

export async function handleChallengeRoutes(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser: OptionalUserFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/challenges')) return null;

  const url = new URL(request.url);

  try {
    // Public catalog metadata
    if (pathname === '/api/challenges/meta' && method === 'GET') {
      return jsonResponse(
        { categories: CHALLENGE_CATEGORIES, difficulties: CHALLENGE_DIFFICULTIES },
        200,
        request,
        env,
      );
    }

    // List / filter / paginate challenges
    if (pathname === '/api/challenges' && method === 'GET') {
      const viewer = await getOptionalUser();
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const category = (url.searchParams.get('category') ?? '').trim();
      const difficulty = (url.searchParams.get('difficulty') ?? '').trim();
      const status = (url.searchParams.get('status') ?? '').trim();
      const skill = (url.searchParams.get('skill') ?? '').trim().toLowerCase();
      const mode = (url.searchParams.get('mode') ?? '').trim();
      const sort = (url.searchParams.get('sort') ?? 'stars').trim();
      const mine = url.searchParams.get('mine') === '1';
      const limit = clampInt(url.searchParams.get('limit'), 24, 1, 60);
      const offset = clampInt(url.searchParams.get('offset'), 0, 0, 5000);

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (mine) {
        if (!viewer) {
          return jsonResponse({ error: 'Sign in required to view your challenges.' }, 401, request, env, { noStore: true });
        }
        conditions.push('c.creator_user_id = ?');
        params.push(viewer.id);
      } else {
        if (viewer && isAdminOrMod(viewer)) {
          // Privileged reviewers can inspect all visibility levels
        } else if (viewer) {
          conditions.push(
            `(c.visibility = 'public' AND c.status != 'draft') OR c.creator_user_id = ? OR (c.guild_id IS NOT NULL AND EXISTS (SELECT 1 FROM guild_members gm WHERE gm.guild_id = c.guild_id AND gm.user_id = ? AND gm.status = 'active'))`,
          );
          params.push(viewer.id, viewer.id);
        } else {
          conditions.push("c.visibility = 'public' AND c.status != 'draft'");
        }
      }

      if (category && VALID_CATEGORIES.has(category)) {
        conditions.push('c.category = ?');
        params.push(category);
      }
      if (difficulty && VALID_DIFFICULTIES.has(difficulty)) {
        conditions.push('c.difficulty = ?');
        params.push(difficulty);
      }
      if (status && VALID_STATUSES.has(status as ChallengeStatus)) {
        conditions.push('c.status = ?');
        params.push(status);
      }
      if (mode && VALID_MODES.has(mode)) {
        conditions.push('c.participation_mode = ?');
        params.push(mode);
      }
      if (q) {
        const pat = `%${q}%`;
        conditions.push('(LOWER(c.title) LIKE ? OR LOWER(c.summary) LIKE ? OR LOWER(c.description) LIKE ? OR LOWER(c.skills_json) LIKE ?)');
        params.push(pat, pat, pat, pat);
      }
      if (skill) {
        conditions.push('LOWER(c.skills_json) LIKE ?');
        params.push(`%${skill}%`);
      }

      const where = conditions.length ? `WHERE ${conditions.map((c) => `(${c})`).join(' AND ')}` : '';
      const orderBy =
        sort === 'reward'
          ? 'c.reward_points DESC, c.created_at DESC'
          : sort === 'newest'
            ? 'c.created_at DESC'
            : sort === 'deadline'
              ? 'CASE WHEN c.deadline_at IS NULL THEN 1 ELSE 0 END, c.deadline_at ASC'
              : 'c.stars_count DESC, c.created_at DESC';

      const [rowsRes, countRow] = await Promise.all([
        env.DB.prepare(
          `SELECT c.*, u.username AS creator_username, u.display_name AS creator_display_name,
                  g.name AS guild_name, g.slug AS guild_slug
           FROM challenges c
           JOIN users u ON u.id = c.creator_user_id
           LEFT JOIN guilds g ON g.id = c.guild_id
           ${where}
           ORDER BY ${orderBy}
           LIMIT ? OFFSET ?`,
        )
          .bind(...params, limit, offset)
          .all<Record<string, unknown>>(),
        env.DB.prepare(`SELECT COUNT(*) AS cnt FROM challenges c ${where}`)
          .bind(...params)
          .first<{ cnt: number }>(),
      ]);

      const rows = rowsRes.results ?? [];
      const starredIds = new Set<string>();
      if (viewer && rows.length > 0) {
        const starRows = await env.DB.prepare(
          'SELECT challenge_id FROM challenge_stars WHERE user_id = ?',
        )
          .bind(viewer.id)
          .all<{ challenge_id: string }>();
        for (const s of starRows.results ?? []) starredIds.add(s.challenge_id);
      }

      return jsonResponse(
        {
          challenges: rows.map((r) => mapChallengeRow(r, starredIds.has(String(r.id)))),
          total: Number(countRow?.cnt ?? 0),
          limit,
          offset,
        },
        200,
        request,
        env,
        { noStore: Boolean(viewer) },
      );
    }

    // Create challenge
    if (pathname === '/api/challenges' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const body = await readJsonBody<Record<string, unknown>>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const d = body.data ?? {};

      const title = typeof d.title === 'string' ? d.title.trim() : '';
      const summary = typeof d.summary === 'string' ? d.summary.trim().slice(0, 300) : '';
      const description = typeof d.description === 'string' ? d.description.trim() : '';
      const category = typeof d.category === 'string' ? d.category.trim() : 'other';
      const difficulty = typeof d.difficulty === 'string' ? d.difficulty.trim() : 'intermediate';
      const participationMode = typeof d.participationMode === 'string' ? d.participationMode.trim() : 'individual';
      const visibility = typeof d.visibility === 'string' ? d.visibility.trim() : 'public';
      const publishNow = d.status === 'open';
      const rewardPoints = Number.parseInt(String(d.rewardPoints ?? 100), 10);

      if (title.length < 5 || title.length > 140) {
        return jsonResponse({ error: 'Challenge title must be between 5 and 140 characters.' }, 400, request, env, { noStore: true });
      }
      if (description.length < 20 || description.length > 12000) {
        return jsonResponse({ error: 'Problem description must be between 20 and 12,000 characters.' }, 400, request, env, { noStore: true });
      }
      if (!VALID_CATEGORIES.has(category)) {
        return jsonResponse({ error: 'Invalid challenge category.' }, 400, request, env, { noStore: true });
      }
      if (!VALID_DIFFICULTIES.has(difficulty)) {
        return jsonResponse({ error: 'Invalid challenge difficulty.' }, 400, request, env, { noStore: true });
      }
      if (!VALID_MODES.has(participationMode)) {
        return jsonResponse({ error: 'Participation mode must be individual, team, or both.' }, 400, request, env, { noStore: true });
      }
      if (!VALID_VISIBILITIES.has(visibility)) {
        return jsonResponse({ error: 'Visibility must be public or private.' }, 400, request, env, { noStore: true });
      }
      if (!Number.isInteger(rewardPoints) || rewardPoints < 0 || rewardPoints > 10000) {
        return jsonResponse({ error: 'Reward points must be an integer between 0 and 10,000.' }, 400, request, env, { noStore: true });
      }

      const repoRes = sanitizeHttpUrl(d.githubRepoUrl);
      if (!repoRes.ok) return jsonResponse({ error: repoRes.error }, 400, request, env, { noStore: true });
      const issueRes = sanitizeHttpUrl(d.githubIssueUrl);
      if (!issueRes.ok) return jsonResponse({ error: issueRes.error }, 400, request, env, { noStore: true });

      const refLinks: string[] = [];
      if (Array.isArray(d.referenceLinks)) {
        for (const item of d.referenceLinks.slice(0, 10)) {
          const check = sanitizeHttpUrl(item);
          if (!check.ok) return jsonResponse({ error: `Reference link invalid: ${check.error}` }, 400, request, env, { noStore: true });
          if (check.value) refLinks.push(check.value);
        }
      }
      const attachments: string[] = [];
      if (Array.isArray(d.attachments)) {
        for (const item of d.attachments.slice(0, 10)) {
          const check = sanitizeHttpUrl(item);
          if (!check.ok) return jsonResponse({ error: `Attachment URL invalid: ${check.error}` }, 400, request, env, { noStore: true });
          if (check.value) attachments.push(check.value);
        }
      }

      let guildId: string | null = null;
      if (typeof d.guildId === 'string' && d.guildId.trim()) {
        const gm = await env.DB.prepare(
          "SELECT guild_id FROM guild_members WHERE guild_id = ? AND user_id = ? AND status = 'active' LIMIT 1",
        )
          .bind(d.guildId.trim(), auth.user.id)
          .first<{ guild_id: string }>();
        if (!gm) {
          return jsonResponse({ error: 'You must be an active member of the guild to link a challenge to it.' }, 403, request, env, { noStore: true });
        }
        guildId = gm.guild_id;
      }

      const deadlineAt = typeof d.deadlineAt === 'string' && d.deadlineAt.trim() ? d.deadlineAt.trim() : null;
      if (deadlineAt && Number.isNaN(Date.parse(deadlineAt))) {
        return jsonResponse({ error: 'Deadline must be a valid ISO date.' }, 400, request, env, { noStore: true });
      }

      const id = `chl-${crypto.randomUUID()}`;
      const slug = await generateUniqueSlug(env.DB, 'challenges', slugifyEcosystemTitle(title));
      const now = new Date().toISOString();
      const status: ChallengeStatus = publishNow ? 'open' : 'draft';
      const skills = normalizeSkillTokens(Array.isArray(d.skills) ? (d.skills as string[]) : []);

      await env.DB.prepare(
        `INSERT INTO challenges (
           id, slug, creator_user_id, guild_id, title, summary, description,
           category, difficulty, skills_json, expected_outcome, acceptance_criteria,
           reference_links_json, attachments_json, github_repo_url, github_issue_url,
           deadline_at, reward_points, financial_reward_note, participation_mode,
           visibility, status, stars_count, submissions_count, creator_reputation_awarded,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`,
      )
        .bind(
          id,
          slug,
          auth.user.id,
          guildId,
          title,
          summary || description.slice(0, 180),
          description,
          category,
          difficulty,
          JSON.stringify(skills),
          typeof d.expectedOutcome === 'string' ? d.expectedOutcome.trim().slice(0, 3000) : '',
          typeof d.acceptanceCriteria === 'string' ? d.acceptanceCriteria.trim().slice(0, 3000) : '',
          JSON.stringify(refLinks),
          JSON.stringify(attachments),
          repoRes.value,
          issueRes.value,
          deadlineAt,
          rewardPoints,
          typeof d.financialRewardNote === 'string' ? d.financialRewardNote.trim().slice(0, 200) : '',
          participationMode,
          visibility,
          status,
          now,
          now,
        )
        .run();

      await writeEcosystemAudit(env.DB, auth.user.id, 'challenge.created', 'challenge', id, { status, category, difficulty });
      const created = await resolveChallengeBySlugOrId(env.DB, id);
      return jsonResponse({ challenge: created ? mapChallengeRow(created, false) : null }, 201, request, env, { noStore: true });
    }

    // Star / unstar toggle
    const starMatch = /^\/api\/challenges\/([^/]+)\/star$/.exec(pathname);
    if (starMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const challenge = await resolveChallengeBySlugOrId(env.DB, safeDecode(starMatch[1]));
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });
      const canSee = await canViewPrivateChallenge(env.DB, challenge, auth.user.id, isAdminOrMod(auth.user));
      if (!canSee) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });
      if (challenge.creator_user_id === auth.user.id) {
        return jsonResponse({ error: 'Creators cannot star their own challenge.' }, 400, request, env, { noStore: true });
      }

      const challengeId = String(challenge.id);
      const existing = await env.DB.prepare(
        'SELECT id FROM challenge_stars WHERE challenge_id = ? AND user_id = ? LIMIT 1',
      )
        .bind(challengeId, auth.user.id)
        .first<{ id: string }>();

      if (existing) {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM challenge_stars WHERE id = ?').bind(existing.id),
          env.DB.prepare('UPDATE challenges SET stars_count = MAX(0, stars_count - 1) WHERE id = ?').bind(challengeId),
        ]);
        const updated = await env.DB.prepare('SELECT stars_count FROM challenges WHERE id = ?').bind(challengeId).first<{ stars_count: number }>();
        return jsonResponse({ starred: false, starsCount: Number(updated?.stars_count ?? 0) }, 200, request, env, { noStore: true });
      }

      try {
        await env.DB.batch([
          env.DB.prepare(
            'INSERT INTO challenge_stars (id, challenge_id, user_id, created_at) VALUES (?, ?, ?, ?)',
          ).bind(`cst-${crypto.randomUUID()}`, challengeId, auth.user.id, new Date().toISOString()),
          env.DB.prepare('UPDATE challenges SET stars_count = stars_count + 1 WHERE id = ?').bind(challengeId),
        ]);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          const updated = await env.DB.prepare('SELECT stars_count FROM challenges WHERE id = ?').bind(challengeId).first<{ stars_count: number }>();
          return jsonResponse({ starred: true, starsCount: Number(updated?.stars_count ?? 0) }, 200, request, env, { noStore: true });
        }
        throw err;
      }

      const updated = await env.DB.prepare('SELECT stars_count FROM challenges WHERE id = ?').bind(challengeId).first<{ stars_count: number }>();
      await createEcosystemNotification(
        env.DB,
        String(challenge.creator_user_id),
        'system',
        `@${auth.user.username} starred your challenge "${String(challenge.title)}".`,
        `/challenges/${String(challenge.slug)}`,
      );
      return jsonResponse({ starred: true, starsCount: Number(updated?.stars_count ?? 0) }, 200, request, env, { noStore: true });
    }

    // Lifecycle status update
    const statusMatch = /^\/api\/challenges\/([^/]+)\/status$/.exec(pathname);
    if (statusMatch && method === 'PATCH') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const challenge = await resolveChallengeBySlugOrId(env.DB, safeDecode(statusMatch[1]));
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });

      const isAdmin = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
      const isCreator = challenge.creator_user_id === auth.user.id;
      if (!isCreator && !isAdmin) {
        return jsonResponse({ error: 'Only the challenge creator or a moderator can change status.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ status?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const nextStatus = String(body.data?.status ?? '') as ChallengeStatus;
      if (!VALID_STATUSES.has(nextStatus)) {
        return jsonResponse({ error: 'Invalid challenge status.' }, 400, request, env, { noStore: true });
      }
      const fromStatus = String(challenge.status) as ChallengeStatus;
      if (!canTransitionChallengeStatus(fromStatus, nextStatus, isAdmin)) {
        return jsonResponse(
          { error: `Cannot transition challenge from "${fromStatus}" to "${nextStatus}".` },
          400,
          request,
          env,
          { noStore: true },
        );
      }
      await env.DB.prepare('UPDATE challenges SET status = ?, updated_at = ? WHERE id = ?')
        .bind(nextStatus, new Date().toISOString(), String(challenge.id))
        .run();
      await writeEcosystemAudit(env.DB, auth.user.id, `challenge.status_${nextStatus}`, 'challenge', String(challenge.id), { fromStatus, nextStatus });
      return jsonResponse({ ok: true, id: String(challenge.id), status: nextStatus }, 200, request, env, { noStore: true });
    }

    // Create submission (with revision numbering + creator block + optional GitHub evidence check)
    const submitMatch = /^\/api\/challenges\/([^/]+)\/submissions$/.exec(pathname);
    if (submitMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const challenge = await resolveChallengeBySlugOrId(env.DB, safeDecode(submitMatch[1]));
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });
      const canSee = await canViewPrivateChallenge(env.DB, challenge, auth.user.id, isAdminOrMod(auth.user));
      if (!canSee) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });

      if (!canCreatorSubmitToChallenge(String(challenge.creator_user_id), auth.user.id)) {
        return jsonResponse({ error: 'Challenge creators cannot submit solutions to their own challenge.' }, 403, request, env, { noStore: true });
      }
      if (!['open', 'in_progress'].includes(String(challenge.status))) {
        return jsonResponse({ error: 'This challenge is not currently accepting submissions.' }, 400, request, env, { noStore: true });
      }
      if (challenge.deadline_at && Date.now() > Date.parse(String(challenge.deadline_at))) {
        return jsonResponse({ error: 'The submission deadline for this challenge has passed.' }, 400, request, env, { noStore: true });
      }

      const body = await readJsonBody<Record<string, unknown>>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const d = body.data ?? {};
      const title = typeof d.title === 'string' ? d.title.trim() : '';
      const summary = typeof d.summary === 'string' ? d.summary.trim() : '';
      if (title.length < 4 || title.length > 140) {
        return jsonResponse({ error: 'Submission title must be between 4 and 140 characters.' }, 400, request, env, { noStore: true });
      }
      if (summary.length < 15 || summary.length > 8000) {
        return jsonResponse({ error: 'Detailed explanation must be between 15 and 8,000 characters.' }, 400, request, env, { noStore: true });
      }

      const ghRepo = sanitizeHttpUrl(d.githubRepoUrl);
      if (!ghRepo.ok) return jsonResponse({ error: ghRepo.error }, 400, request, env, { noStore: true });
      const ghPr = sanitizeHttpUrl(d.githubPrUrl);
      if (!ghPr.ok) return jsonResponse({ error: ghPr.error }, 400, request, env, { noStore: true });
      const demo = sanitizeHttpUrl(d.demoUrl);
      if (!demo.ok) return jsonResponse({ error: demo.error }, 400, request, env, { noStore: true });
      const docs = sanitizeHttpUrl(d.docsUrl);
      if (!docs.ok) return jsonResponse({ error: docs.error }, 400, request, env, { noStore: true });
      const video = sanitizeHttpUrl(d.videoUrl);
      if (!video.ok) return jsonResponse({ error: video.error }, 400, request, env, { noStore: true });

      const attachments: string[] = [];
      if (Array.isArray(d.attachments)) {
        for (const item of d.attachments.slice(0, 8)) {
          const check = sanitizeHttpUrl(item);
          if (!check.ok) return jsonResponse({ error: `Attachment invalid: ${check.error}` }, 400, request, env, { noStore: true });
          if (check.value) attachments.push(check.value);
        }
      }

      // Verify guild/squad attribution if supplied
      let guildId: string | null = null;
      let squadId: string | null = null;
      if (typeof d.guildId === 'string' && d.guildId.trim()) {
        const gm = await env.DB.prepare(
          "SELECT guild_id FROM guild_members WHERE guild_id = ? AND user_id = ? AND status = 'active' LIMIT 1",
        )
          .bind(d.guildId.trim(), auth.user.id)
          .first<{ guild_id: string }>();
        if (!gm) return jsonResponse({ error: 'You must be an active member of the attributed guild.' }, 403, request, env, { noStore: true });
        guildId = gm.guild_id;
        if (typeof d.squadId === 'string' && d.squadId.trim()) {
          const sm = await env.DB.prepare(
            `SELECT s.id FROM squads s
             JOIN squad_members m ON m.squad_id = s.id
             WHERE s.id = ? AND s.guild_id = ? AND m.user_id = ? LIMIT 1`,
          )
            .bind(d.squadId.trim(), guildId, auth.user.id)
            .first<{ id: string }>();
          if (!sm) return jsonResponse({ error: 'You must belong to the attributed squad.' }, 403, request, env, { noStore: true });
          squadId = sm.id;
        }
      }

      // Lightweight server-side GitHub link check against linked user GitHub repo cache (never trusts client verified flag)
      let githubVerified = 0;
      let githubEvidenceNote = '';
      if (ghRepo.value || ghPr.value) {
        const targetUrl = ghRepo.value || ghPr.value || '';
        const match = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)/i.exec(targetUrl);
        if (match) {
          const fullName = `${match[1]}/${match[2].replace(/\.git$/i, '')}`.toLowerCase();
          try {
            const cached = await env.DB.prepare(
              'SELECT full_name FROM github_repo_cache WHERE LOWER(full_name) = ? LIMIT 1',
            )
              .bind(fullName)
              .first<{ full_name: string }>();
            if (cached) {
              githubVerified = 1;
              githubEvidenceNote = `Matched synced GitHub repository ${cached.full_name}.`;
            } else {
              githubEvidenceNote = `GitHub reference recorded (${fullName}). Connect repository in Draftwork for automated verification.`;
            }
          } catch {
            githubEvidenceNote = `GitHub reference recorded (${fullName}).`;
          }
        }
      }

      const revRow = await env.DB.prepare(
        'SELECT COALESCE(MAX(revision_number), 0) AS maxRev FROM challenge_submissions WHERE challenge_id = ? AND submitter_user_id = ?',
      )
        .bind(String(challenge.id), auth.user.id)
        .first<{ maxRev: number }>();
      const revisionNumber = Number(revRow?.maxRev ?? 0) + 1;
      const subId = `sub-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const contributors = normalizeSkillTokens(Array.isArray(d.contributorUsernames) ? (d.contributorUsernames as string[]) : []);

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO challenge_submissions (
             id, challenge_id, submitter_user_id, guild_id, squad_id, revision_number,
             title, summary, github_repo_url, github_pr_url, demo_url, docs_url, video_url,
             attachments_json, contributor_usernames_json, github_verified, github_evidence_note,
             status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?)`,
        ).bind(
          subId,
          String(challenge.id),
          auth.user.id,
          guildId,
          squadId,
          revisionNumber,
          title,
          summary,
          ghRepo.value,
          ghPr.value,
          demo.value,
          docs.value,
          video.value,
          JSON.stringify(attachments),
          JSON.stringify(contributors),
          githubVerified,
          githubEvidenceNote,
          now,
          now,
        ),
        env.DB.prepare(
          `UPDATE challenges
           SET submissions_count = submissions_count + 1,
               status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
               updated_at = ?
           WHERE id = ?`,
        ).bind(now, String(challenge.id)),
      ]);

      await createEcosystemNotification(
        env.DB,
        String(challenge.creator_user_id),
        'system',
        `@${auth.user.username} submitted "${title}" (rev ${revisionNumber}) to "${String(challenge.title)}".`,
        `/challenges/${String(challenge.slug)}`,
      );
      if (githubVerified === 1) {
        await maybeAwardAchievement(env.DB, auth.user.id, 'open_source_contributor', 'submission', subId, auth.user.id);
      }

      const row = await env.DB.prepare(
        `SELECT s.*, u.username AS submitter_username, u.display_name AS submitter_display_name,
                g.name AS guild_name, sq.name AS squad_name
         FROM challenge_submissions s
         JOIN users u ON u.id = s.submitter_user_id
         LEFT JOIN guilds g ON g.id = s.guild_id
         LEFT JOIN squads sq ON sq.id = s.squad_id
         WHERE s.id = ? LIMIT 1`,
      )
        .bind(subId)
        .first<Record<string, unknown>>();
      return jsonResponse({ submission: row ? mapSubmissionRow(row) : null }, 201, request, env, { noStore: true });
    }

    // Add review / question / revision request to a submission
    const reviewMatch = /^\/api\/challenges\/([^/]+)\/submissions\/([^/]+)\/reviews$/.exec(pathname);
    if (reviewMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const challenge = await resolveChallengeBySlugOrId(env.DB, safeDecode(reviewMatch[1]));
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });
      const submissionId = safeDecode(reviewMatch[2]);
      const submission = await env.DB.prepare(
        'SELECT id, submitter_user_id, title FROM challenge_submissions WHERE id = ? AND challenge_id = ? LIMIT 1',
      )
        .bind(submissionId, String(challenge.id))
        .first<{ id: string; submitter_user_id: string; title: string }>();
      if (!submission) return jsonResponse({ error: 'Submission not found.' }, 404, request, env, { noStore: true });

      const isCreator = challenge.creator_user_id === auth.user.id;
      const isSubmitter = submission.submitter_user_id === auth.user.id;
      const isPrivileged = isAdminOrMod(auth.user);
      if (!isCreator && !isSubmitter && !isPrivileged) {
        return jsonResponse({ error: 'Only the challenge creator, submitter, or moderator can review this submission.' }, 403, request, env, { noStore: true });
      }

      const body = await readJsonBody<{ reviewType?: string; body?: string; score?: number | null }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const reviewType = String(body.data?.reviewType ?? 'comment');
      if (!['comment', 'question', 'revision_request', 'evaluation'].includes(reviewType)) {
        return jsonResponse({ error: 'Invalid review type.' }, 400, request, env, { noStore: true });
      }
      if ((reviewType === 'revision_request' || reviewType === 'evaluation') && !isCreator && !isPrivileged) {
        return jsonResponse({ error: 'Only the challenge creator or moderator can request revisions or score submissions.' }, 403, request, env, { noStore: true });
      }
      const text = typeof body.data?.body === 'string' ? body.data.body.trim() : '';
      if (text.length < 3 || text.length > 4000) {
        return jsonResponse({ error: 'Review comment must be between 3 and 4,000 characters.' }, 400, request, env, { noStore: true });
      }
      const scoreRaw = body.data?.score;
      const score = scoreRaw === undefined || scoreRaw === null ? null : Number(scoreRaw);
      if (score !== null && (!Number.isInteger(score) || score < 0 || score > 100)) {
        return jsonResponse({ error: 'Score must be an integer between 0 and 100.' }, 400, request, env, { noStore: true });
      }

      const reviewId = `rev-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO challenge_reviews (id, challenge_id, submission_id, reviewer_user_id, review_type, body, score, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(reviewId, String(challenge.id), submission.id, auth.user.id, reviewType, text, score, now),
        ...(reviewType === 'revision_request'
          ? [
              env.DB.prepare(
                "UPDATE challenge_submissions SET status = 'needs_revision', updated_at = ? WHERE id = ? AND challenge_id = ?",
              ).bind(now, submission.id, String(challenge.id)),
            ]
          : []),
      ]);
      const recipientId = auth.user.id === submission.submitter_user_id ? String(challenge.creator_user_id) : submission.submitter_user_id;
      await createEcosystemNotification(
        env.DB,
        recipientId,
        'discussion_reply',
        `New ${reviewType.replace('_', ' ')} on "${submission.title}" in "${String(challenge.title)}".`,
        `/challenges/${String(challenge.slug)}`,
      );
      return jsonResponse({ review: { id: reviewId, submissionId: submission.id, reviewType, body: text, score, reviewerUsername: auth.user.username, createdAt: now } }, 201, request, env, { noStore: true });
    }

    // Creator award decision (single or multi-winner, partial award, documented team allocation)
    const awardMatch = /^\/api\/challenges\/([^/]+)\/awards$/.exec(pathname);
    if (awardMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const challenge = await resolveChallengeBySlugOrId(env.DB, safeDecode(awardMatch[1]));
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });
      const isCreator = challenge.creator_user_id === auth.user.id;
      const isAdmin = auth.user.platform_role === 'admin';
      if (!isCreator && !isAdmin) {
        return jsonResponse({ error: 'Only the challenge creator or platform admin can award solutions.' }, 403, request, env, { noStore: true });
      }
      if (['cancelled', 'draft'].includes(String(challenge.status))) {
        return jsonResponse({ error: 'Awards cannot be issued for draft or cancelled challenges.' }, 400, request, env, { noStore: true });
      }

      const body = await readJsonBody<{
        submissionId?: string;
        awardRank?: number;
        awardedPoints?: number;
        isPartial?: boolean;
        decisionExplanation?: string;
        allocations?: RewardAllocationInput[];
        markCompleted?: boolean;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const d = body.data ?? {};
      const submissionId = typeof d.submissionId === 'string' ? d.submissionId.trim() : '';
      const submission = await env.DB.prepare(
        'SELECT * FROM challenge_submissions WHERE id = ? AND challenge_id = ? LIMIT 1',
      )
        .bind(submissionId, String(challenge.id))
        .first<Record<string, unknown>>();
      if (!submission) return jsonResponse({ error: 'Submission not found.' }, 404, request, env, { noStore: true });
      if (String(submission.submitter_user_id) === String(challenge.creator_user_id)) {
        return jsonResponse({ error: 'Creators cannot award points to themselves.' }, 403, request, env, { noStore: true });
      }

      const awardRank = Number.isInteger(d.awardRank) && Number(d.awardRank) >= 1 ? Number(d.awardRank) : 1;
      const awardedPoints = d.awardedPoints === undefined ? Number(challenge.reward_points) : Number(d.awardedPoints);
      const allocations = Array.isArray(d.allocations) ? d.allocations : [];
      const explanation = typeof d.decisionExplanation === 'string' ? d.decisionExplanation.trim() : '';
      if (explanation.length < 10) {
        return jsonResponse({ error: 'Provide a clear decision explanation (at least 10 characters).' }, 400, request, env, { noStore: true });
      }
      const allocCheck = validateRewardAllocation(awardedPoints, allocations);
      if (!allocCheck.ok) {
        return jsonResponse({ error: allocCheck.error }, 400, request, env, { noStore: true });
      }

      // Resolve allocation recipients if provided (strictly non-creator users)
      const resolvedAllocations: Array<{ userId: string; username: string; points: number; note: string }> = [];
      if (allocations.length > 0) {
        for (const item of allocations) {
          const userRow = item.userId
            ? await env.DB.prepare('SELECT id, username FROM users WHERE id = ? LIMIT 1').bind(item.userId).first<{ id: string; username: string }>()
            : await env.DB.prepare('SELECT id, username FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1').bind(item.username ?? '').first<{ id: string; username: string }>();
          if (!userRow) return jsonResponse({ error: `Allocation recipient "${item.username ?? item.userId}" not found.` }, 400, request, env, { noStore: true });
          if (userRow.id === String(challenge.creator_user_id)) {
            return jsonResponse({ error: 'Challenge creators cannot receive solver rewards for their own challenge.' }, 400, request, env, { noStore: true });
          }
          resolvedAllocations.push({ userId: userRow.id, username: userRow.username, points: item.points, note: (item.note ?? '').slice(0, 200) });
        }
      } else {
        const subUser = await env.DB.prepare('SELECT id, username FROM users WHERE id = ? LIMIT 1')
          .bind(String(submission.submitter_user_id))
          .first<{ id: string; username: string }>();
        if (subUser && awardedPoints > 0) {
          resolvedAllocations.push({ userId: subUser.id, username: subUser.username, points: awardedPoints, note: 'Primary solver award' });
        }
      }

      const awardId = `awd-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const nextSubStatus = awardRank === 1 ? 'winner' : 'accepted';

      try {
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO challenge_awards (
               id, challenge_id, submission_id, award_rank, awarded_points, is_partial,
               allocation_json, decision_explanation, awarded_by_user_id, status, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
          ).bind(
            awardId,
            String(challenge.id),
            submissionId,
            awardRank,
            awardedPoints,
            d.isPartial || awardedPoints < Number(challenge.reward_points) ? 1 : 0,
            JSON.stringify(resolvedAllocations),
            explanation,
            auth.user.id,
            now,
          ),
          env.DB.prepare('UPDATE challenge_submissions SET status = ?, updated_at = ? WHERE id = ?').bind(nextSubStatus, now, submissionId),
          ...(d.markCompleted
            ? [env.DB.prepare("UPDATE challenges SET status = 'completed', updated_at = ? WHERE id = ?").bind(now, String(challenge.id))]
            : []),
        ]);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return jsonResponse({ error: 'An award has already been recorded for this submission.' }, 409, request, env, { noStore: true });
        }
        throw err;
      }

      // Append idempotent reputation ledger awards for each documented recipient
      for (const recipient of resolvedAllocations) {
        await appendReputationEntry(env.DB, {
          userId: recipient.userId,
          guildId: submission.guild_id ? String(submission.guild_id) : null,
          squadId: submission.squad_id ? String(submission.squad_id) : null,
          entryType: 'award',
          category: 'challenge_solver',
          sourceType: 'challenge_award',
          sourceId: awardId,
          amount: recipient.points,
          reason: `Rank #${awardRank} solution for "${String(challenge.title)}"${recipient.note ? ` (${recipient.note})` : ''}`,
          idempotencyKey: `challenge_award:${awardId}:${recipient.userId}`,
          createdByUserId: auth.user.id,
        });
        // Additive unified Draftwork Points (DP) award — completely separate from PR ledger
        await tryAwardDpNonFatal(env.DB, {
          userId: recipient.userId,
          policyKey: awardRank === 1 ? 'challenge_solution_exceptional' : 'challenge_solution_accepted',
          requestedAmount: awardRank === 1 ? 200 : 100,
          sourceSystem: 'challenges',
          sourceEventId: awardId,
          idempotencyKey: `dp-challenge:${awardId}:${recipient.userId}`,
          description: `Rank #${awardRank} challenge solution: "${String(challenge.title)}"`,
          metadata: { challengeId: String(challenge.id), awardRank, submissionId },
          actorUserId: auth.user.id,
          actorService: 'challenge_award',
        });
        await maybeAwardAchievement(env.DB, recipient.userId, 'first_accepted_solution', 'challenge_award', awardId, auth.user.id);
        if (awardRank === 1) {
          await maybeAwardAchievement(env.DB, recipient.userId, 'challenge_champion', 'challenge_award', awardId, auth.user.id);
        }
        const winCountRow = await env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM challenge_submissions WHERE submitter_user_id = ? AND status IN ('winner', 'accepted')",
        )
          .bind(recipient.userId)
          .first<{ cnt: number }>();
        if (Number(winCountRow?.cnt ?? 0) >= 3) {
          await maybeAwardAchievement(env.DB, recipient.userId, 'consistent_contributor', 'challenge_award', awardId, auth.user.id);
        }
        await createEcosystemNotification(
          env.DB,
          recipient.userId,
          'contribution_approval',
          `Awarded ${recipient.points} reputation points for "${String(challenge.title)}" (rank #${awardRank}).`,
          `/challenges/${String(challenge.slug)}`,
        );
      }

      // Award creator reputation once atomically when their published challenge receives its first accepted solution
      if (!challenge.creator_reputation_awarded) {
        const claimCreatorRep = await env.DB.prepare(
          'UPDATE challenges SET creator_reputation_awarded = 1, updated_at = ? WHERE id = ? AND creator_reputation_awarded = 0',
        )
          .bind(now, String(challenge.id))
          .run();
        if (Number(claimCreatorRep.meta?.changes ?? 0) === 1) {
          await appendReputationEntry(env.DB, {
            userId: String(challenge.creator_user_id),
            guildId: challenge.guild_id ? String(challenge.guild_id) : null,
            entryType: 'award',
            category: 'challenge_creator',
            sourceType: 'challenge',
            sourceId: String(challenge.id),
            amount: 25,
            reason: `Created challenge "${String(challenge.title)}" with accepted solution`,
            idempotencyKey: `challenge_creator:${String(challenge.id)}`,
            createdByUserId: auth.user.id,
          });
          await maybeAwardAchievement(env.DB, String(challenge.creator_user_id), 'problem_creator', 'challenge', String(challenge.id), auth.user.id);
        }
      }

      await writeEcosystemAudit(env.DB, auth.user.id, 'challenge.award_issued', 'challenge', String(challenge.id), {
        awardId,
        submissionId,
        awardRank,
        awardedPoints,
        recipientCount: resolvedAllocations.length,
      });

      return jsonResponse(
        {
          award: {
            id: awardId,
            challengeId: String(challenge.id),
            submissionId,
            awardRank,
            awardedPoints,
            allocations: resolvedAllocations,
            decisionExplanation: explanation,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true },
      );
    }

    // Single challenge detail (with submissions, reviews, awards, guild entries)
    const detailMatch = /^\/api\/challenges\/([^/]+)$/.exec(pathname);
    if (detailMatch && method === 'GET') {
      const viewer = await getOptionalUser();
      const challenge = await resolveChallengeBySlugOrId(env.DB, safeDecode(detailMatch[1]));
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env);
      const canSee = await canViewPrivateChallenge(env.DB, challenge, viewer?.id ?? null, viewer ? isAdminOrMod(viewer) : false);
      if (!canSee) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });

      const challengeId = String(challenge.id);
      const [starRow, subsRes, reviewsRes, awardsRes, guildEntriesRes] = await Promise.all([
        viewer
          ? env.DB.prepare('SELECT id FROM challenge_stars WHERE challenge_id = ? AND user_id = ? LIMIT 1')
              .bind(challengeId, viewer.id)
              .first()
          : Promise.resolve(null),
        env.DB.prepare(
          `SELECT s.*, u.username AS submitter_username, u.display_name AS submitter_display_name,
                  g.name AS guild_name, sq.name AS squad_name
           FROM challenge_submissions s
           JOIN users u ON u.id = s.submitter_user_id
           LEFT JOIN guilds g ON g.id = s.guild_id
           LEFT JOIN squads sq ON sq.id = s.squad_id
           WHERE s.challenge_id = ?
           ORDER BY s.created_at DESC`,
        )
          .bind(challengeId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT r.*, u.username AS reviewer_username, u.display_name AS reviewer_display_name
           FROM challenge_reviews r
           JOIN users u ON u.id = r.reviewer_user_id
           WHERE r.challenge_id = ?
           ORDER BY r.created_at ASC`,
        )
          .bind(challengeId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT a.*, u.username AS awarded_by_username
           FROM challenge_awards a
           JOIN users u ON u.id = a.awarded_by_user_id
           WHERE a.challenge_id = ?
           ORDER BY a.award_rank ASC, a.created_at ASC`,
        )
          .bind(challengeId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT ge.id, ge.guild_id AS guildId, g.name AS guildName, g.slug AS guildSlug,
                  ge.squad_id AS squadId, sq.name AS squadName, ge.allocation_notes AS allocationNotes,
                  ge.created_at AS createdAt
           FROM guild_challenge_entries ge
           JOIN guilds g ON g.id = ge.guild_id
           LEFT JOIN squads sq ON sq.id = ge.squad_id
           WHERE ge.challenge_id = ?`,
        )
          .bind(challengeId)
          .all<Record<string, unknown>>(),
      ]);

      return jsonResponse(
        {
          challenge: mapChallengeRow(challenge, Boolean(starRow)),
          submissions: (subsRes.results ?? []).map(mapSubmissionRow),
          reviews: (reviewsRes.results ?? []).map((r) => ({
            id: String(r.id),
            submissionId: String(r.submission_id),
            reviewerUsername: String(r.reviewer_username),
            reviewerDisplayName: String(r.reviewer_display_name),
            reviewType: String(r.review_type),
            body: String(r.body),
            score: r.score === null || r.score === undefined ? null : Number(r.score),
            createdAt: String(r.created_at),
          })),
          awards: (awardsRes.results ?? []).map((a) => ({
            id: String(a.id),
            submissionId: String(a.submission_id),
            awardRank: Number(a.award_rank),
            awardedPoints: Number(a.awarded_points),
            isPartial: Boolean(a.is_partial),
            allocations: (() => {
              try {
                return JSON.parse(String(a.allocation_json ?? '[]'));
              } catch {
                return [];
              }
            })(),
            decisionExplanation: String(a.decision_explanation),
            awardedByUsername: String(a.awarded_by_username),
            status: String(a.status),
            createdAt: String(a.created_at),
          })),
          guildEntries: guildEntriesRes.results ?? [],
        },
        200,
        request,
        env,
        { noStore: Boolean(viewer) },
      );
    }

    return null;
  } catch (err) {
    if (isMissingSchemaError(err)) return pendingEcosystem(request, env);
    throw err;
  }
}
