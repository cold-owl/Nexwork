/**
 * Cloudflare Workers + D1 handler for Guilds, Squads, Guild Competitions, and
 * Collaboration Open Roles / Applications (extending existing `projects` & `project_members`).
 * Backed by additive migration 0021_draftwork_ecosystem.sql.
 */
import {
  COLLABORATION_TYPE_LABELS,
  hasGuildPermission,
  normalizeSkillTokens,
  slugifyEcosystemTitle,
  type GuildRole,
} from '../../src/lib/ecosystemPlatform.ts';
import { isMissingSchemaError, isUniqueConstraintError } from './d1Compat.ts';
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

const VALID_COLLAB_TYPES = new Set<string>(Object.keys(COLLABORATION_TYPE_LABELS));
const VALID_COMP_STATUSES = new Set(['paid', 'unpaid', 'equity', 'volunteer']);
const VALID_EXP_LEVELS = new Set(['beginner', 'intermediate', 'advanced', 'lead']);
const VALID_GUILD_ROLES = new Set<GuildRole>(['owner', 'admin', 'moderator', 'recruiter', 'member']);
const VALID_RECRUITMENT = new Set(['open', 'invite_only', 'closed']);

async function logGuildEvent(
  db: Env['DB'],
  guildId: string,
  userId: string,
  actorUserId: string | null,
  eventType: string,
  detail = '',
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO guild_membership_events (id, guild_id, user_id, actor_user_id, event_type, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(`ge-${crypto.randomUUID()}`, guildId, userId, actorUserId, eventType, detail.slice(0, 240), new Date().toISOString())
      .run();
  } catch {
    // Non-fatal history record
  }
}

async function resolveGuildBySlugOrId(db: Env['DB'], slugOrId: string) {
  return db
    .prepare(
      `SELECT g.*, u.username AS owner_username, u.display_name AS owner_display_name,
              (SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id AND m.status = 'active') AS member_count,
              (SELECT COUNT(*) FROM squads s WHERE s.guild_id = g.id) AS squad_count,
              (SELECT COALESCE(SUM(r.amount), 0) FROM reputation_ledger r WHERE r.guild_id = g.id) AS reputation_total
       FROM guilds g
       JOIN users u ON u.id = g.owner_user_id
       WHERE g.slug = ? OR g.id = ?
       LIMIT 1`,
    )
    .bind(slugOrId, slugOrId)
    .first<Record<string, unknown>>();
}

function mapGuildRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    logoUrl: row.logo_url ? String(row.logo_url) : null,
    bannerUrl: row.banner_url ? String(row.banner_url) : null,
    description: String(row.description ?? ''),
    rules: String(row.rules ?? ''),
    specializations: parseJsonStringArray(row.specializations_json),
    skills: parseJsonStringArray(row.skills_json),
    visibility: String(row.visibility ?? 'public'),
    recruitmentStatus: String(row.recruitment_status ?? 'open'),
    ownerUserId: String(row.owner_user_id),
    ownerUsername: row.owner_username ? String(row.owner_username) : null,
    ownerDisplayName: row.owner_display_name ? String(row.owner_display_name) : null,
    memberCount: Number(row.member_count ?? 0),
    squadCount: Number(row.squad_count ?? 0),
    reputationTotal: Number(row.reputation_total ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

async function getViewerGuildRole(db: Env['DB'], guildId: string, userId: string | null): Promise<{ role: GuildRole; status: string } | null> {
  if (!userId) return null;
  const row = await db
    .prepare('SELECT role, status FROM guild_members WHERE guild_id = ? AND user_id = ? LIMIT 1')
    .bind(guildId, userId)
    .first<{ role: GuildRole; status: string }>();
  return row ?? null;
}

export async function handleGuildsAndCollabRoutes(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser: OptionalUserFn,
): Promise<Response | null> {
  const isGuildRoute = pathname.startsWith('/api/guilds');
  const isCollabRoute = pathname.startsWith('/api/collaboration');
  if (!isGuildRoute && !isCollabRoute) return null;

  const url = new URL(request.url);

  try {
    // =======================================================================
    // GUILDS & SQUADS
    // =======================================================================
    if (pathname === '/api/guilds' && method === 'GET') {
      const viewer = await getOptionalUser();
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const skill = (url.searchParams.get('skill') ?? '').trim().toLowerCase();
      const recruitment = (url.searchParams.get('recruitment') ?? '').trim();
      const mine = url.searchParams.get('mine') === '1';
      const limit = clampInt(url.searchParams.get('limit'), 24, 1, 60);
      const offset = clampInt(url.searchParams.get('offset'), 0, 0, 2000);

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (mine) {
        if (!viewer) return jsonResponse({ error: 'Sign in required.' }, 401, request, env, { noStore: true });
        conditions.push("EXISTS (SELECT 1 FROM guild_members gm WHERE gm.guild_id = g.id AND gm.user_id = ? AND gm.status = 'active')");
        params.push(viewer.id);
      } else if (viewer && isAdminOrMod(viewer)) {
        // Privileged viewers can list all guilds for moderation
      } else if (viewer) {
        conditions.push("(g.visibility = 'public' OR EXISTS (SELECT 1 FROM guild_members gm WHERE gm.guild_id = g.id AND gm.user_id = ? AND gm.status = 'active'))");
        params.push(viewer.id);
      } else {
        conditions.push("g.visibility = 'public'");
      }

      if (q) {
        const pat = `%${q}%`;
        conditions.push('(LOWER(g.name) LIKE ? OR LOWER(g.description) LIKE ? OR LOWER(g.specializations_json) LIKE ?)');
        params.push(pat, pat, pat);
      }
      if (skill) {
        conditions.push('(LOWER(g.skills_json) LIKE ? OR LOWER(g.specializations_json) LIKE ?)');
        params.push(`%${skill}%`, `%${skill}%`);
      }
      if (recruitment && VALID_RECRUITMENT.has(recruitment)) {
        conditions.push('g.recruitment_status = ?');
        params.push(recruitment);
      }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const [rowsRes, countRow] = await Promise.all([
        env.DB.prepare(
          `SELECT g.*, u.username AS owner_username, u.display_name AS owner_display_name,
                  (SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id AND m.status = 'active') AS member_count,
                  (SELECT COUNT(*) FROM squads s WHERE s.guild_id = g.id) AS squad_count,
                  (SELECT COALESCE(SUM(r.amount), 0) FROM reputation_ledger r WHERE r.guild_id = g.id) AS reputation_total
           FROM guilds g
           JOIN users u ON u.id = g.owner_user_id
           ${where}
           ORDER BY reputation_total DESC, member_count DESC, g.created_at DESC
           LIMIT ? OFFSET ?`,
        )
          .bind(...params, limit, offset)
          .all<Record<string, unknown>>(),
        env.DB.prepare(`SELECT COUNT(*) AS cnt FROM guilds g ${where}`)
          .bind(...params)
          .first<{ cnt: number }>(),
      ]);

      return jsonResponse(
        {
          guilds: (rowsRes.results ?? []).map(mapGuildRow),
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

    // Create guild
    if (pathname === '/api/guilds' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const body = await readJsonBody<Record<string, unknown>>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const d = body.data ?? {};
      const name = typeof d.name === 'string' ? d.name.trim() : '';
      const description = typeof d.description === 'string' ? d.description.trim() : '';
      if (name.length < 3 || name.length > 80) {
        return jsonResponse({ error: 'Guild name must be between 3 and 80 characters.' }, 400, request, env, { noStore: true });
      }
      if (description.length < 10 || description.length > 3000) {
        return jsonResponse({ error: 'Guild description must be between 10 and 3,000 characters.' }, 400, request, env, { noStore: true });
      }
      const logoRes = sanitizeHttpUrl(d.logoUrl);
      const bannerRes = sanitizeHttpUrl(d.bannerUrl);
      if (!logoRes.ok) return jsonResponse({ error: logoRes.error }, 400, request, env, { noStore: true });
      if (!bannerRes.ok) return jsonResponse({ error: bannerRes.error }, 400, request, env, { noStore: true });

      const visibility = d.visibility === 'private' ? 'private' : 'public';
      const recruitmentStatus = VALID_RECRUITMENT.has(String(d.recruitmentStatus ?? 'open'))
        ? String(d.recruitmentStatus ?? 'open')
        : 'open';
      const specializations = normalizeSkillTokens(Array.isArray(d.specializations) ? (d.specializations as string[]) : []);
      const skills = normalizeSkillTokens(Array.isArray(d.skills) ? (d.skills as string[]) : []);
      const rules = typeof d.rules === 'string' ? d.rules.trim().slice(0, 4000) : '';

      const id = `gld-${crypto.randomUUID()}`;
      const slug = await generateUniqueSlug(env.DB, 'guilds', slugifyEcosystemTitle(name));
      const now = new Date().toISOString();

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO guilds (
             id, slug, name, logo_url, banner_url, description, rules,
             specializations_json, skills_json, visibility, recruitment_status,
             owner_user_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          id,
          slug,
          name,
          logoRes.value,
          bannerRes.value,
          description,
          rules,
          JSON.stringify(specializations),
          JSON.stringify(skills),
          visibility,
          recruitmentStatus,
          auth.user.id,
          now,
          now,
        ),
        env.DB.prepare(
          `INSERT INTO guild_members (id, guild_id, user_id, role, status, join_message, joined_at, updated_at)
           VALUES (?, ?, ?, 'owner', 'active', 'Founder', ?, ?)`,
        ).bind(`gm-${crypto.randomUUID()}`, id, auth.user.id, now, now),
      ]);

      await logGuildEvent(env.DB, id, auth.user.id, auth.user.id, 'guild_created', `Founded ${name}`);
      await maybeAwardAchievement(env.DB, auth.user.id, 'guild_founder', 'guild', id, auth.user.id);
      await appendReputationEntry(env.DB, {
        userId: auth.user.id,
        guildId: id,
        entryType: 'award',
        category: 'guild_contribution',
        sourceType: 'guild',
        sourceId: id,
        amount: 20,
        reason: `Founded guild "${name}"`,
        idempotencyKey: `guild_founder_rep:${id}:${auth.user.id}`,
        createdByUserId: auth.user.id,
      });
      await writeEcosystemAudit(env.DB, auth.user.id, 'guild.created', 'guild', id, { slug, visibility });

      const created = await resolveGuildBySlugOrId(env.DB, id);
      return jsonResponse({ guild: created ? mapGuildRow(created) : null }, 201, request, env, { noStore: true });
    }

    // Respond to pending guild invitation
    const inviteRespondMatch = /^\/api\/guilds\/invitations\/([^/]+)\/respond$/.exec(pathname);
    if (inviteRespondMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const inviteId = safeDecode(inviteRespondMatch[1]);
      const invite = await env.DB.prepare(
        'SELECT * FROM guild_invitations WHERE id = ? AND invited_user_id = ? LIMIT 1',
      )
        .bind(inviteId, auth.user.id)
        .first<Record<string, unknown>>();
      if (!invite) return jsonResponse({ error: 'Invitation not found.' }, 404, request, env, { noStore: true });
      if (invite.status !== 'pending') {
        return jsonResponse({ error: `Invitation is already ${String(invite.status)}.` }, 400, request, env, { noStore: true });
      }
      if (Date.now() > Date.parse(String(invite.expires_at))) {
        return jsonResponse({ error: 'This invitation has expired.' }, 400, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ accept?: boolean }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const accept = Boolean(body.data?.accept);
      const now = new Date().toISOString();
      const guildId = String(invite.guild_id);

      if (accept) {
        await env.DB.batch([
          env.DB.prepare("UPDATE guild_invitations SET status = 'accepted', responded_at = ? WHERE id = ?").bind(now, inviteId),
          env.DB.prepare(
            `INSERT INTO guild_members (id, guild_id, user_id, role, status, join_message, joined_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', 'Accepted invitation', ?, ?)
             ON CONFLICT(guild_id, user_id) DO UPDATE SET role = excluded.role, status = 'active', updated_at = excluded.updated_at`,
          ).bind(`gm-${crypto.randomUUID()}`, guildId, auth.user.id, String(invite.role), now, now),
        ]);
        await logGuildEvent(env.DB, guildId, auth.user.id, auth.user.id, 'invite_accepted', `Joined as ${String(invite.role)}`);
      } else {
        await env.DB.prepare("UPDATE guild_invitations SET status = 'declined', responded_at = ? WHERE id = ?")
          .bind(now, inviteId)
          .run();
        await logGuildEvent(env.DB, guildId, auth.user.id, auth.user.id, 'invite_declined');
      }
      return jsonResponse({ ok: true, status: accept ? 'accepted' : 'declined' }, 200, request, env, { noStore: true });
    }

    // Guild detail
    const guildDetailMatch = /^\/api\/guilds\/([^/]+)$/.exec(pathname);
    if (guildDetailMatch && method === 'GET') {
      const viewer = await getOptionalUser();
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(guildDetailMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env);
      const guildId = String(guild.id);
      const membership = await getViewerGuildRole(env.DB, guildId, viewer?.id ?? null);
      const isPrivileged = viewer ? isAdminOrMod(viewer) : false;

      if (guild.visibility === 'private' && membership?.status !== 'active' && !isPrivileged) {
        return jsonResponse({ error: 'This guild is private.' }, 403, request, env, { noStore: true });
      }

      const [membersRes, squadsRes, eventsRes, entriesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT m.id, m.user_id AS userId, u.username, u.display_name AS displayName,
                  m.role, m.status, m.join_message AS joinMessage, m.joined_at AS joinedAt
           FROM guild_members m
           JOIN users u ON u.id = m.user_id
           WHERE m.guild_id = ? AND m.status IN ('active'${membership && hasGuildPermission(membership.role, 'manage_members') && membership.status === 'active' ? ", 'pending'" : ''})
           ORDER BY CASE m.role WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'moderator' THEN 3 WHEN 'recruiter' THEN 4 ELSE 5 END, m.joined_at ASC`,
        )
          .bind(guildId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT s.id, s.slug, s.name, s.specialization, s.description,
                  s.leader_user_id AS leaderUserId, u.username AS leaderUsername,
                  p.slug AS projectSlug, p.name AS projectName,
                  (SELECT COUNT(*) FROM squad_members sm WHERE sm.squad_id = s.id) AS memberCount,
                  (SELECT COALESCE(SUM(r.amount), 0) FROM reputation_ledger r WHERE r.squad_id = s.id) AS reputationTotal
           FROM squads s
           JOIN users u ON u.id = s.leader_user_id
           LEFT JOIN projects p ON p.id = s.project_id
           WHERE s.guild_id = ?
           ORDER BY reputationTotal DESC, s.created_at ASC`,
        )
          .bind(guildId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT e.id, e.event_type AS eventType, e.detail, e.created_at AS createdAt,
                  u.username AS username, a.username AS actorUsername
           FROM guild_membership_events e
           JOIN users u ON u.id = e.user_id
           LEFT JOIN users a ON a.id = e.actor_user_id
           WHERE e.guild_id = ?
           ORDER BY e.created_at DESC
           LIMIT 30`,
        )
          .bind(guildId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT ge.id, ge.challenge_id AS challengeId, c.slug AS challengeSlug,
                  c.title AS challengeTitle, c.status AS challengeStatus, c.reward_points AS rewardPoints,
                  ge.squad_id AS squadId, sq.name AS squadName, ge.allocation_notes AS allocationNotes,
                  ge.created_at AS createdAt
           FROM guild_challenge_entries ge
           JOIN challenges c ON c.id = ge.challenge_id
           LEFT JOIN squads sq ON sq.id = ge.squad_id
           WHERE ge.guild_id = ?
           ORDER BY ge.created_at DESC`,
        )
          .bind(guildId)
          .all<Record<string, unknown>>(),
      ]);

      return jsonResponse(
        {
          guild: mapGuildRow(guild),
          viewerMembership: membership,
          members: membersRes.results ?? [],
          squads: squadsRes.results ?? [],
          history: eventsRes.results ?? [],
          challengeEntries: entriesRes.results ?? [],
        },
        200,
        request,
        env,
        { noStore: Boolean(viewer) },
      );
    }

    // Request to join guild
    const joinMatch = /^\/api\/guilds\/([^/]+)\/join$/.exec(pathname);
    if (joinMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(joinMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      if (guild.recruitment_status !== 'open') {
        return jsonResponse({ error: `This guild is currently ${String(guild.recruitment_status).replace('_', ' ')}.` }, 400, request, env, { noStore: true });
      }
      const existing = await getViewerGuildRole(env.DB, String(guild.id), auth.user.id);
      if (existing && existing.status === 'active') {
        return jsonResponse({ error: 'You are already an active member of this guild.' }, 409, request, env, { noStore: true });
      }
      if (existing && existing.status === 'pending') {
        return jsonResponse({ error: 'Your join request is already pending review.' }, 409, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ message?: string }>(request);
      const message = body.ok && typeof body.data?.message === 'string' ? body.data.message.trim().slice(0, 500) : '';
      const now = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO guild_members (id, guild_id, user_id, role, status, join_message, joined_at, updated_at)
         VALUES (?, ?, ?, 'member', 'pending', ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET status = 'pending', join_message = excluded.join_message, updated_at = excluded.updated_at`,
      )
        .bind(`gm-${crypto.randomUUID()}`, String(guild.id), auth.user.id, message, now, now)
        .run();
      await logGuildEvent(env.DB, String(guild.id), auth.user.id, auth.user.id, 'join_requested');
      await createEcosystemNotification(
        env.DB,
        String(guild.owner_user_id),
        'invitation',
        `@${auth.user.username} requested to join "${String(guild.name)}".`,
        `/guilds/${String(guild.slug)}`,
      );
      return jsonResponse({ ok: true, status: 'pending' }, 201, request, env, { noStore: true });
    }

    // Leave guild
    const leaveMatch = /^\/api\/guilds\/([^/]+)\/leave$/.exec(pathname);
    if (leaveMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(leaveMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      if (guild.owner_user_id === auth.user.id) {
        return jsonResponse({ error: 'Guild owners cannot leave without transferring ownership first.' }, 400, request, env, { noStore: true });
      }
      const res = await env.DB.prepare(
        "UPDATE guild_members SET status = 'left', updated_at = ? WHERE guild_id = ? AND user_id = ? AND status = 'active'",
      )
        .bind(new Date().toISOString(), String(guild.id), auth.user.id)
        .run();
      if (!Number(res.meta?.changes ?? 0)) {
        return jsonResponse({ error: 'You are not an active member of this guild.' }, 400, request, env, { noStore: true });
      }
      await env.DB.prepare(
        'DELETE FROM squad_members WHERE user_id = ? AND squad_id IN (SELECT id FROM squads WHERE guild_id = ?)',
      )
        .bind(auth.user.id, String(guild.id))
        .run();
      await logGuildEvent(env.DB, String(guild.id), auth.user.id, auth.user.id, 'member_left');
      return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
    }

    // Invite user to guild
    const inviteMatch = /^\/api\/guilds\/([^/]+)\/invitations$/.exec(pathname);
    if (inviteMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(inviteMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      const membership = await getViewerGuildRole(env.DB, String(guild.id), auth.user.id);
      if (!membership || membership.status !== 'active' || !hasGuildPermission(membership.role, 'invite')) {
        return jsonResponse({ error: 'Recruiter, moderator, admin, or owner role is required to invite members.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ username?: string; role?: string; message?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const targetUser = await env.DB.prepare('SELECT id, username FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1')
        .bind(String(body.data?.username ?? '').trim())
        .first<{ id: string; username: string }>();
      if (!targetUser) return jsonResponse({ error: 'User not found.' }, 404, request, env, { noStore: true });
      const desiredRole = String(body.data?.role ?? 'member') as GuildRole;
      if (!['admin', 'moderator', 'recruiter', 'member'].includes(desiredRole)) {
        return jsonResponse({ error: 'Invalid invited role.' }, 400, request, env, { noStore: true });
      }
      if (desiredRole === 'admin' && membership.role !== 'owner') {
        return jsonResponse({ error: 'Only the guild owner can invite administrators.' }, 403, request, env, { noStore: true });
      }
      const id = `ginv-${crypto.randomUUID()}`;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare(
        `INSERT INTO guild_invitations (id, guild_id, invited_user_id, invited_by_user_id, role, message, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
        .bind(
          id,
          String(guild.id),
          targetUser.id,
          auth.user.id,
          desiredRole,
          String(body.data?.message ?? '').trim().slice(0, 400),
          expiresAt,
          now.toISOString(),
        )
        .run();
      await createEcosystemNotification(
        env.DB,
        targetUser.id,
        'invitation',
        `@${auth.user.username} invited you to join guild "${String(guild.name)}" as ${desiredRole}.`,
        `/guilds/${String(guild.slug)}`,
      );
      await logGuildEvent(env.DB, String(guild.id), targetUser.id, auth.user.id, 'member_invited', `Invited as ${desiredRole}`);
      return jsonResponse({ invitation: { id, guildId: String(guild.id), invitedUsername: targetUser.username, role: desiredRole, status: 'pending', expiresAt } }, 201, request, env, { noStore: true });
    }

    // Manage member (approve / reject / role change / remove)
    const memberPatchMatch = /^\/api\/guilds\/([^/]+)\/members\/([^/]+)$/.exec(pathname);
    if (memberPatchMatch && method === 'PATCH') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(memberPatchMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      const actor = await getViewerGuildRole(env.DB, String(guild.id), auth.user.id);
      if (!actor || actor.status !== 'active' || !hasGuildPermission(actor.role, 'manage_members')) {
        return jsonResponse({ error: 'Only guild owners or administrators can manage members.' }, 403, request, env, { noStore: true });
      }
      const targetUserId = safeDecode(memberPatchMatch[2]);
      if (targetUserId === String(guild.owner_user_id)) {
        return jsonResponse({ error: 'The guild owner role cannot be modified here.' }, 400, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ status?: string; role?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const targetMember = await getViewerGuildRole(env.DB, String(guild.id), targetUserId);
      if (!targetMember) return jsonResponse({ error: 'Membership record not found.' }, 404, request, env, { noStore: true });

      const nextStatus = body.data?.status && ['active', 'rejected', 'removed'].includes(body.data.status)
        ? body.data.status
        : targetMember.status;
      const nextRole = body.data?.role && VALID_GUILD_ROLES.has(body.data.role as GuildRole) && body.data.role !== 'owner'
        ? (body.data.role as GuildRole)
        : targetMember.role;
      if (nextRole === 'admin' && actor.role !== 'owner') {
        return jsonResponse({ error: 'Only the guild owner can assign administrator roles.' }, 403, request, env, { noStore: true });
      }

      await env.DB.prepare(
        'UPDATE guild_members SET status = ?, role = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?',
      )
        .bind(nextStatus, nextRole, new Date().toISOString(), String(guild.id), targetUserId)
        .run();
      await logGuildEvent(env.DB, String(guild.id), targetUserId, auth.user.id, 'member_updated', `${nextStatus} (${nextRole})`);
      await createEcosystemNotification(
        env.DB,
        targetUserId,
        'system',
        `Your membership in "${String(guild.name)}" was updated to ${nextStatus} (${nextRole}).`,
        `/guilds/${String(guild.slug)}`,
      );
      return jsonResponse({ ok: true, status: nextStatus, role: nextRole }, 200, request, env, { noStore: true });
    }

    // Create squad inside guild
    const squadCreateMatch = /^\/api\/guilds\/([^/]+)\/squads$/.exec(pathname);
    if (squadCreateMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(squadCreateMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      const actor = await getViewerGuildRole(env.DB, String(guild.id), auth.user.id);
      if (!actor || actor.status !== 'active' || !hasGuildPermission(actor.role, 'create_squad')) {
        return jsonResponse({ error: 'Guild owner or administrator role is required to create squads.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ name?: string; specialization?: string; description?: string; projectId?: string | null }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const name = typeof body.data?.name === 'string' ? body.data.name.trim() : '';
      if (name.length < 2 || name.length > 60) {
        return jsonResponse({ error: 'Squad name must be between 2 and 60 characters.' }, 400, request, env, { noStore: true });
      }
      const id = `sqd-${crypto.randomUUID()}`;
      const slug = await generateUniqueSlug(env.DB, 'squads', slugifyEcosystemTitle(name), String(guild.id));
      const now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO squads (id, guild_id, slug, name, specialization, description, leader_user_id, project_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          id,
          String(guild.id),
          slug,
          name,
          String(body.data?.specialization ?? '').trim().slice(0, 80),
          String(body.data?.description ?? '').trim().slice(0, 600),
          auth.user.id,
          body.data?.projectId || null,
          now,
          now,
        ),
        env.DB.prepare(
          "INSERT INTO squad_members (id, squad_id, user_id, squad_role, joined_at) VALUES (?, ?, ?, 'leader', ?)",
        ).bind(`sm-${crypto.randomUUID()}`, id, auth.user.id, now),
      ]);
      return jsonResponse({ squad: { id, guildId: String(guild.id), slug, name, memberCount: 1 } }, 201, request, env, { noStore: true });
    }

    // Join squad (must be active member of parent guild)
    const squadJoinMatch = /^\/api\/guilds\/([^/]+)\/squads\/([^/]+)\/join$/.exec(pathname);
    if (squadJoinMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(squadJoinMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      const gm = await getViewerGuildRole(env.DB, String(guild.id), auth.user.id);
      if (!gm || gm.status !== 'active') {
        return jsonResponse({ error: 'Join the guild before joining a squad.' }, 403, request, env, { noStore: true });
      }
      const squadId = safeDecode(squadJoinMatch[2]);
      const squad = await env.DB.prepare('SELECT id FROM squads WHERE id = ? AND guild_id = ? LIMIT 1')
        .bind(squadId, String(guild.id))
        .first();
      if (!squad) return jsonResponse({ error: 'Squad not found.' }, 404, request, env, { noStore: true });
      try {
        await env.DB.prepare(
          "INSERT INTO squad_members (id, squad_id, user_id, squad_role, joined_at) VALUES (?, ?, ?, 'member', ?)",
        )
          .bind(`sm-${crypto.randomUUID()}`, squadId, auth.user.id, new Date().toISOString())
          .run();
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
      }
      return jsonResponse({ ok: true, squadId }, 200, request, env, { noStore: true });
    }

    // Enter guild/squad into a challenge
    const guildChalMatch = /^\/api\/guilds\/([^/]+)\/challenges$/.exec(pathname);
    if (guildChalMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const guild = await resolveGuildBySlugOrId(env.DB, safeDecode(guildChalMatch[1]));
      if (!guild) return jsonResponse({ error: 'Guild not found.' }, 404, request, env, { noStore: true });
      const gm = await getViewerGuildRole(env.DB, String(guild.id), auth.user.id);
      if (!gm || gm.status !== 'active' || !hasGuildPermission(gm.role, 'enter_challenge')) {
        return jsonResponse({ error: 'Moderator, admin, or owner role is required to enter a guild in a challenge.' }, 403, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ challengeSlug?: string; squadId?: string | null; allocationNotes?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const challenge = await env.DB.prepare('SELECT id, creator_user_id, participation_mode, status FROM challenges WHERE slug = ? OR id = ? LIMIT 1')
        .bind(String(body.data?.challengeSlug ?? ''), String(body.data?.challengeSlug ?? ''))
        .first<{ id: string; creator_user_id: string; participation_mode: string; status: string }>();
      if (!challenge) return jsonResponse({ error: 'Challenge not found.' }, 404, request, env, { noStore: true });
      if (challenge.participation_mode === 'individual') {
        return jsonResponse({ error: 'This challenge is individual-only.' }, 400, request, env, { noStore: true });
      }
      if (!['open', 'in_progress'].includes(challenge.status)) {
        return jsonResponse({ error: 'Challenge is not open for new entries.' }, 400, request, env, { noStore: true });
      }
      try {
        await env.DB.prepare(
          `INSERT INTO guild_challenge_entries (id, challenge_id, guild_id, squad_id, registered_by_user_id, allocation_notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            `gce-${crypto.randomUUID()}`,
            challenge.id,
            String(guild.id),
            body.data?.squadId || null,
            auth.user.id,
            String(body.data?.allocationNotes ?? '').trim().slice(0, 600),
            new Date().toISOString(),
          )
          .run();
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return jsonResponse({ error: 'Your guild is already entered in this challenge.' }, 409, request, env, { noStore: true });
        }
        throw err;
      }
      return jsonResponse({ ok: true }, 201, request, env, { noStore: true });
    }

    // =======================================================================
    // COLLABORATION OPEN ROLES & APPLICATIONS (extends existing `projects`)
    // =======================================================================
    if (pathname === '/api/collaboration/roles' && method === 'GET') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const collabType = (url.searchParams.get('type') ?? '').trim();
      const comp = (url.searchParams.get('compensation') ?? '').trim();
      const skill = (url.searchParams.get('skill') ?? '').trim().toLowerCase();
      const projectSlug = (url.searchParams.get('projectSlug') ?? '').trim();
      const limit = clampInt(url.searchParams.get('limit'), 24, 1, 60);
      const offset = clampInt(url.searchParams.get('offset'), 0, 0, 2000);

      const conditions: string[] = ["r.status = 'open'", "p.visibility = 'public'"];
      const params: unknown[] = [];
      if (projectSlug) {
        conditions.length = 0;
        conditions.push('p.slug = ?');
        params.push(projectSlug);
      }
      if (collabType && VALID_COLLAB_TYPES.has(collabType)) {
        conditions.push('r.collaboration_type = ?');
        params.push(collabType);
      }
      if (comp && VALID_COMP_STATUSES.has(comp)) {
        conditions.push('r.compensation_status = ?');
        params.push(comp);
      }
      if (q) {
        const pat = `%${q}%`;
        conditions.push('(LOWER(r.title) LIKE ? OR LOWER(p.name) LIKE ? OR LOWER(r.required_skills_json) LIKE ?)');
        params.push(pat, pat, pat);
      }
      if (skill) {
        conditions.push('LOWER(r.required_skills_json) LIKE ?');
        params.push(`%${skill}%`);
      }
      const where = `WHERE ${conditions.join(' AND ')}`;
      const [rowsRes, countRow] = await Promise.all([
        env.DB.prepare(
          `SELECT r.*, p.slug AS project_slug, p.name AS project_name, p.maturity_level AS project_maturity,
                  p.repository_url AS project_repo_url, u.username AS creator_username,
                  (SELECT COUNT(*) FROM collaboration_applications ca WHERE ca.role_id = r.id) AS applications_count
           FROM collaboration_roles r
           JOIN projects p ON p.id = r.project_id
           JOIN users u ON u.id = r.created_by_user_id
           ${where}
           ORDER BY r.created_at DESC
           LIMIT ? OFFSET ?`,
        )
          .bind(...params, limit, offset)
          .all<Record<string, unknown>>(),
        env.DB.prepare(`SELECT COUNT(*) AS cnt FROM collaboration_roles r JOIN projects p ON p.id = r.project_id ${where}`)
          .bind(...params)
          .first<{ cnt: number }>(),
      ]);

      return jsonResponse(
        {
          roles: (rowsRes.results ?? []).map((r) => ({
            id: String(r.id),
            projectId: String(r.project_id),
            projectSlug: String(r.project_slug),
            projectName: String(r.project_name),
            projectMaturity: String(r.project_maturity),
            projectRepoUrl: r.project_repo_url ? String(r.project_repo_url) : null,
            creatorUsername: String(r.creator_username),
            title: String(r.title),
            roleCategory: String(r.role_category),
            collaborationType: String(r.collaboration_type),
            responsibilities: String(r.responsibilities ?? ''),
            requiredSkills: parseJsonStringArray(r.required_skills_json),
            experienceLevel: String(r.experience_level),
            openingsCount: Number(r.openings_count),
            filledCount: Number(r.filled_count),
            compensationStatus: String(r.compensation_status),
            expectedDuration: String(r.expected_duration ?? ''),
            deadlineAt: r.deadline_at ? String(r.deadline_at) : null,
            status: String(r.status),
            applicationsCount: Number(r.applications_count ?? 0),
            createdAt: String(r.created_at),
          })),
          total: Number(countRow?.cnt ?? 0),
          limit,
          offset,
        },
        200,
        request,
        env,
      );
    }

    // Create open collaboration role on an existing project
    if (pathname === '/api/collaboration/roles' && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const body = await readJsonBody<Record<string, unknown>>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const d = body.data ?? {};
      const projectRef = String(d.projectSlug ?? d.projectId ?? '').trim();
      const project = await env.DB.prepare('SELECT id, slug, owner_id FROM projects WHERE slug = ? OR id = ? LIMIT 1')
        .bind(projectRef, projectRef)
        .first<{ id: string; slug: string; owner_id: string }>();
      if (!project) return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });

      const membership = await env.DB.prepare(
        "SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active' LIMIT 1",
      )
        .bind(project.id, auth.user.id)
        .first<{ role: string }>();
      const canManage = project.owner_id === auth.user.id || membership?.role === 'owner' || membership?.role === 'maintainer' || auth.user.platform_role === 'admin';
      if (!canManage) {
        return jsonResponse({ error: 'Only project owners or maintainers can publish open roles.' }, 403, request, env, { noStore: true });
      }

      const title = typeof d.title === 'string' ? d.title.trim() : '';
      if (title.length < 3 || title.length > 100) {
        return jsonResponse({ error: 'Role title must be between 3 and 100 characters.' }, 400, request, env, { noStore: true });
      }
      const collabType = VALID_COLLAB_TYPES.has(String(d.collaborationType ?? 'open_source'))
        ? String(d.collaborationType ?? 'open_source')
        : 'open_source';
      const compStatus = VALID_COMP_STATUSES.has(String(d.compensationStatus ?? 'volunteer'))
        ? String(d.compensationStatus ?? 'volunteer')
        : 'volunteer';
      const expLevel = VALID_EXP_LEVELS.has(String(d.experienceLevel ?? 'intermediate'))
        ? String(d.experienceLevel ?? 'intermediate')
        : 'intermediate';
      const openings = Math.min(Math.max(Number.parseInt(String(d.openingsCount ?? 1), 10) || 1, 1), 50);
      const id = `crole-${crypto.randomUUID()}`;
      const now = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO collaboration_roles (
           id, project_id, created_by_user_id, title, role_category, collaboration_type,
           responsibilities, required_skills_json, experience_level, openings_count,
           filled_count, compensation_status, expected_duration, deadline_at, status,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'open', ?, ?)`,
      )
        .bind(
          id,
          project.id,
          auth.user.id,
          title,
          String(d.roleCategory ?? 'full_stack').slice(0, 40),
          collabType,
          String(d.responsibilities ?? '').trim().slice(0, 2000),
          JSON.stringify(normalizeSkillTokens(Array.isArray(d.requiredSkills) ? (d.requiredSkills as string[]) : [])),
          expLevel,
          openings,
          compStatus,
          String(d.expectedDuration ?? '').trim().slice(0, 80),
          typeof d.deadlineAt === 'string' && d.deadlineAt.trim() ? d.deadlineAt.trim() : null,
          now,
          now,
        )
        .run();
      await writeEcosystemAudit(env.DB, auth.user.id, 'collab.role_created', 'project', project.id, { roleId: id, title });
      return jsonResponse({ role: { id, projectId: project.id, projectSlug: project.slug, title, status: 'open' } }, 201, request, env, { noStore: true });
    }

    // Apply to open collaboration role
    const applyMatch = /^\/api\/collaboration\/roles\/([^/]+)\/apply$/.exec(pathname);
    if (applyMatch && method === 'POST') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const roleId = safeDecode(applyMatch[1]);
      const role = await env.DB.prepare(
        `SELECT r.*, p.slug AS project_slug, p.name AS project_name, p.owner_id AS project_owner_id
         FROM collaboration_roles r
         JOIN projects p ON p.id = r.project_id
         WHERE r.id = ? LIMIT 1`,
      )
        .bind(roleId)
        .first<Record<string, unknown>>();
      if (!role) return jsonResponse({ error: 'Collaboration role not found.' }, 404, request, env, { noStore: true });
      if (role.status !== 'open') return jsonResponse({ error: 'This role is no longer accepting applications.' }, 400, request, env, { noStore: true });
      if (role.project_owner_id === auth.user.id) {
        return jsonResponse({ error: 'Project owners cannot apply to their own open role.' }, 400, request, env, { noStore: true });
      }
      const body = await readJsonBody<{ coverNote?: string; portfolioUrl?: string; githubUrl?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const coverNote = typeof body.data?.coverNote === 'string' ? body.data.coverNote.trim() : '';
      if (coverNote.length < 10 || coverNote.length > 3000) {
        return jsonResponse({ error: 'Cover note must be between 10 and 3,000 characters.' }, 400, request, env, { noStore: true });
      }
      const pUrl = sanitizeHttpUrl(body.data?.portfolioUrl);
      const gUrl = sanitizeHttpUrl(body.data?.githubUrl);
      if (!pUrl.ok) return jsonResponse({ error: pUrl.error }, 400, request, env, { noStore: true });
      if (!gUrl.ok) return jsonResponse({ error: gUrl.error }, 400, request, env, { noStore: true });

      const id = `capp-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      try {
        await env.DB.prepare(
          `INSERT INTO collaboration_applications (
             id, role_id, project_id, applicant_user_id, cover_note,
             portfolio_url, github_url, status, reviewer_note, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted', '', ?, ?)`,
        )
          .bind(id, roleId, String(role.project_id), auth.user.id, coverNote, pUrl.value, gUrl.value, now, now)
          .run();
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return jsonResponse({ error: 'You have already applied to this role.' }, 409, request, env, { noStore: true });
        }
        throw err;
      }

      await createEcosystemNotification(
        env.DB,
        String(role.project_owner_id),
        'invitation',
        `@${auth.user.username} applied for "${String(role.title)}" on "${String(role.project_name)}".`,
        `/projects/${String(role.project_slug)}`,
      );
      return jsonResponse({ application: { id, roleId, status: 'submitted', createdAt: now } }, 201, request, env, { noStore: true });
    }

    // List applications (my applications or managed roles for project owners)
    if (pathname === '/api/collaboration/applications/mine' && method === 'GET') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const rows = await env.DB.prepare(
        `SELECT ca.id, ca.role_id AS roleId, r.title AS roleTitle, r.collaboration_type AS collaborationType,
                p.slug AS projectSlug, p.name AS projectName, ca.status, ca.reviewer_note AS reviewerNote,
                ca.cover_note AS coverNote, ca.created_at AS createdAt, ca.updated_at AS updatedAt
         FROM collaboration_applications ca
         JOIN collaboration_roles r ON r.id = ca.role_id
         JOIN projects p ON p.id = ca.project_id
         WHERE ca.applicant_user_id = ?
         ORDER BY ca.created_at DESC`,
      )
        .bind(auth.user.id)
        .all<Record<string, unknown>>();
      return jsonResponse({ applications: rows.results ?? [] }, 200, request, env, { noStore: true });
    }

    if (pathname === '/api/collaboration/applications/incoming' && method === 'GET') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const rows = await env.DB.prepare(
        `SELECT ca.id, ca.role_id AS roleId, r.title AS roleTitle, p.id AS projectId,
                p.slug AS projectSlug, p.name AS projectName, ca.applicant_user_id AS applicantUserId,
                u.username AS applicantUsername, u.display_name AS applicantDisplayName,
                ca.cover_note AS coverNote, ca.portfolio_url AS portfolioUrl, ca.github_url AS githubUrl,
                ca.status, ca.reviewer_note AS reviewerNote, ca.created_at AS createdAt
         FROM collaboration_applications ca
         JOIN collaboration_roles r ON r.id = ca.role_id
         JOIN projects p ON p.id = ca.project_id
         JOIN users u ON u.id = ca.applicant_user_id
         WHERE p.owner_id = ?
            OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ? AND pm.membership_status = 'active' AND pm.role IN ('owner', 'maintainer'))
         ORDER BY ca.created_at DESC`,
      )
        .bind(auth.user.id, auth.user.id)
        .all<Record<string, unknown>>();
      return jsonResponse({ applications: rows.results ?? [] }, 200, request, env, { noStore: true });
    }

    // Review collaboration application (accept atomically adds to project_members + awards collaboration rep)
    const appPatchMatch = /^\/api\/collaboration\/applications\/([^/]+)$/.exec(pathname);
    if (appPatchMatch && method === 'PATCH') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const appId = safeDecode(appPatchMatch[1]);
      const app = await env.DB.prepare(
        `SELECT ca.*, r.title AS role_title, r.openings_count, r.filled_count,
                p.owner_id AS project_owner_id, p.slug AS project_slug, p.name AS project_name
         FROM collaboration_applications ca
         JOIN collaboration_roles r ON r.id = ca.role_id
         JOIN projects p ON p.id = ca.project_id
         WHERE ca.id = ? LIMIT 1`,
      )
        .bind(appId)
        .first<Record<string, unknown>>();
      if (!app) return jsonResponse({ error: 'Application not found.' }, 404, request, env, { noStore: true });

      const membership = await env.DB.prepare(
        "SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active' LIMIT 1",
      )
        .bind(String(app.project_id), auth.user.id)
        .first<{ role: string }>();
      const canReview =
        app.project_owner_id === auth.user.id ||
        membership?.role === 'owner' ||
        membership?.role === 'maintainer' ||
        auth.user.platform_role === 'admin';
      const isApplicantWithdraw = app.applicant_user_id === auth.user.id;

      const body = await readJsonBody<{ status?: string; reviewerNote?: string }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
      const nextStatus = String(body.data?.status ?? '');
      if (nextStatus === 'withdrawn' && isApplicantWithdraw) {
        const withdrawRes = await env.DB.prepare(
          "UPDATE collaboration_applications SET status = 'withdrawn', updated_at = ? WHERE id = ? AND status IN ('submitted', 'shortlisted', 'info_requested')",
        )
          .bind(new Date().toISOString(), appId)
          .run();
        if (Number(withdrawRes.meta?.changes ?? 0) !== 1) {
          return jsonResponse({ error: 'Only pending applications can be withdrawn.' }, 409, request, env, { noStore: true });
        }
        return jsonResponse({ ok: true, status: 'withdrawn' }, 200, request, env, { noStore: true });
      }
      if (!canReview) {
        return jsonResponse({ error: 'Only project owners or maintainers can review applications.' }, 403, request, env, { noStore: true });
      }
      if (!['shortlisted', 'info_requested', 'accepted', 'rejected'].includes(nextStatus)) {
        return jsonResponse({ error: 'Invalid application status.' }, 400, request, env, { noStore: true });
      }

      const now = new Date().toISOString();
      const note = typeof body.data?.reviewerNote === 'string' ? body.data.reviewerNote.trim().slice(0, 1000) : '';

      if (nextStatus === 'accepted' && app.status !== 'accepted') {
        const batchResults = await env.DB.batch([
          env.DB.prepare(
            `UPDATE collaboration_applications
             SET status = 'accepted', reviewer_note = ?, reviewed_by_user_id = ?, updated_at = ?
             WHERE id = ? AND status != 'accepted'
               AND EXISTS (
                 SELECT 1 FROM collaboration_roles
                 WHERE id = ? AND filled_count < openings_count
               )`,
          ).bind(note, auth.user.id, now, appId, String(app.role_id)),
          env.DB.prepare(
            `UPDATE collaboration_roles
             SET filled_count = filled_count + 1,
                 status = CASE WHEN filled_count + 1 >= openings_count THEN 'filled' ELSE 'open' END,
                 updated_at = ?
             WHERE id = ? AND filled_count < openings_count
               AND EXISTS (
                 SELECT 1 FROM collaboration_applications
                 WHERE id = ? AND status = 'accepted' AND updated_at = ?
               )`,
          ).bind(now, String(app.role_id), appId, now),
          env.DB.prepare(
            `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
             SELECT ?, ?, ?, 'contributor', 'active', ?
             WHERE EXISTS (
               SELECT 1 FROM collaboration_applications
               WHERE id = ? AND status = 'accepted' AND updated_at = ?
             )
             ON CONFLICT(project_id, user_id) DO UPDATE SET membership_status = 'active'`,
          ).bind(`pm-${crypto.randomUUID()}`, String(app.project_id), String(app.applicant_user_id), now, appId, now),
        ]);

        if (Number(batchResults[0]?.meta?.changes ?? 0) !== 1) {
          return jsonResponse(
            { error: 'Application was already accepted or this collaboration role has no remaining openings.' },
            409,
            request,
            env,
            { noStore: true },
          );
        }

        // Award collaboration reputation idempotently to both collaborator and team builder
        await appendReputationEntry(env.DB, {
          userId: String(app.applicant_user_id),
          entryType: 'award',
          category: 'collaboration',
          sourceType: 'collab_application',
          sourceId: appId,
          amount: 20,
          reason: `Accepted onto "${String(app.project_name)}" as ${String(app.role_title)}`,
          idempotencyKey: `collab_accept_applicant:${appId}`,
          createdByUserId: auth.user.id,
        });
        await appendReputationEntry(env.DB, {
          userId: String(app.project_owner_id),
          entryType: 'award',
          category: 'collaboration',
          sourceType: 'collab_application',
          sourceId: appId,
          amount: 15,
          reason: `Built project team by accepting collaborator for "${String(app.role_title)}"`,
          idempotencyKey: `collab_accept_owner:${appId}`,
          createdByUserId: auth.user.id,
        });
        await maybeAwardAchievement(env.DB, String(app.project_owner_id), 'team_builder', 'collab_application', appId, auth.user.id);
        const acceptedCount = await env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM collaboration_applications ca JOIN projects p ON p.id = ca.project_id WHERE p.owner_id = ? AND ca.status = 'accepted'",
        )
          .bind(String(app.project_owner_id))
          .first<{ cnt: number }>();
        if (Number(acceptedCount?.cnt ?? 0) >= 3) {
          await maybeAwardAchievement(env.DB, String(app.project_owner_id), 'collaboration_leader', 'collab_application', appId, auth.user.id);
        }
      } else {
        await env.DB.prepare(
          'UPDATE collaboration_applications SET status = ?, reviewer_note = ?, reviewed_by_user_id = ?, updated_at = ? WHERE id = ?',
        )
          .bind(nextStatus, note, auth.user.id, now, appId)
          .run();
      }

      await createEcosystemNotification(
        env.DB,
        String(app.applicant_user_id),
        'system',
        `Your application for "${String(app.role_title)}" on "${String(app.project_name)}" is now ${nextStatus.replace('_', ' ')}.`,
        `/projects/${String(app.project_slug)}`,
      );
      return jsonResponse({ ok: true, status: nextStatus }, 200, request, env, { noStore: true });
    }

    return null;
  } catch (err) {
    if (isMissingSchemaError(err)) return pendingEcosystem(request, env);
    throw err;
  }
}
