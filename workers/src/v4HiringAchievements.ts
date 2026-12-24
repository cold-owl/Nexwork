/**
 * Cloudflare Workers + D1 handler for Draftwork 4.0 Public Case Studies,
 * External Achievements & 4-Tier Verification, Talent Discovery / Hiring Pipeline,
 * and Distinct Project Contracts.
 *
 * Backed by additive D1 migrations 0009 (organizations, opportunities, opportunity_applications)
 * and 0011_v4_professional_marketplace.sql.
 *
 * Safeguards:
 * - Strictly parameterized SQL queries throughout.
 * - Session-derived identity only; never trusts client-supplied userId/ownerId.
 * - Never allows self-assigning provider_verified or evidence_verified.
 * - Private recruiter notes are strictly inaccessible to applicants and outsiders.
 * - Outbound URL validation blocks non-http/https schemes; Codeforces sync hits only the fixed official API host.
 * - Returns honest 501 migration_pending strictly when underlying D1 tables are missing.
 */
import {
  EMPLOYMENT_TYPE_LABELS,
  HIRING_STAGE_LABELS,
  canTransitionHiringStage,
  checkMarketplaceEligibility,
  type EmploymentOpportunityType,
  type HiringPipelineStage,
} from '../../src/lib/ecoMarketplace.ts';
import {
  buildProviderProfileUrl,
  canUserSetVerificationStatus,
  findProviderSpec,
  type AchievementVerificationStatus,
} from '../../src/lib/ecoProviders.ts';
import { isMissingSchemaError, isUniqueConstraintError, normalizeSlug, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { D1Database, Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type GetOptionalUserFn = () => Promise<UserRow | null>;

const DEFAULT_ALLOWED_SECTIONS = ['portfolio', 'projects', 'contributions', 'achievements', 'services'];
const VALID_OPPORTUNITY_TYPES = Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentOpportunityType[];
const VALID_HIRING_STAGES = Object.keys(HIRING_STAGE_LABELS) as HiringPipelineStage[];

function pendingV4(request: Request, env: Env): Response {
  return jsonResponse(
    {
      error: 'This feature requires additive D1 migration 0011_v4_professional_marketplace.sql, which is awaiting production approval.',
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

function isAdminOrMod(user: UserRow): boolean {
  return user.platform_role === 'admin' || user.platform_role === 'moderator';
}

function sanitizeHttpUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'URL must be a string.' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
    }
    return { ok: true, value: u.toString() };
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter((s) => s.length > 0 && s.length <= maxLen)
    .slice(0, maxItems);
}

function mapConnectionRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    providerId: String(row.provider_id),
    externalHandle: String(row.external_handle),
    profileUrl: String(row.profile_url),
    integrationMode: String(row.integration_mode),
    connectionStatus: String(row.connection_status),
    grantedScopes: safeJsonParse<string[]>(String(row.granted_scopes_json ?? '[]'), []),
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAchievementRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    connectionId: row.connection_id ? String(row.connection_id) : null,
    providerId: String(row.provider_id),
    externalId: row.external_id ? String(row.external_id) : null,
    externalHandle: String(row.external_handle),
    title: String(row.title),
    metricLabel: String(row.metric_label ?? ''),
    metricValue: String(row.metric_value ?? ''),
    awardOrRank: row.award_or_rank ? String(row.award_or_rank) : null,
    evidenceUrl: row.evidence_url ? String(row.evidence_url) : null,
    verificationStatus: String(row.verification_status) as AchievementVerificationStatus,
    verificationMethod: String(row.verification_method ?? 'user_submitted'),
    isPublic: Boolean(row.is_public),
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapCaseStudyRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    slug: String(row.slug),
    title: String(row.title),
    projectSlug: row.project_slug ? String(row.project_slug) : null,
    projectContext: String(row.project_context ?? ''),
    problemStatement: String(row.problem_statement ?? ''),
    contributionSummary: String(row.contribution_summary ?? ''),
    individualResponsibilities: String(row.individual_responsibilities ?? ''),
    technologies: safeJsonParse<string[]>(String(row.technologies_json ?? '[]'), []),
    technicalApproach: String(row.technical_approach ?? ''),
    measurableOutcomes: String(row.measurable_outcomes ?? ''),
    collaborators: safeJsonParse<string[]>(String(row.collaborators_json ?? '[]'), []),
    evidenceUrls: safeJsonParse<string[]>(String(row.evidence_urls_json ?? '[]'), []),
    mediaUrls: safeJsonParse<string[]>(String(row.media_urls_json ?? '[]'), []),
    verificationStatus: String(row.verification_status ?? 'self_reported'),
    isPublic: Boolean(row.is_public),
    isFeatured: Boolean(row.is_featured),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapOpportunityTypeToCompensation(type: EmploymentOpportunityType): 'paid' | 'stipend' | 'unpaid_open_source' {
  if (type === 'internship') return 'stipend';
  if (type === 'mentorship_learning' || type === 'research_collaboration') return 'unpaid_open_source';
  return 'paid';
}

function dbStatusToStage(status: string, shortlisted: number): HiringPipelineStage {
  if (status === 'submitted') return 'received';
  if (status === 'reviewing') return shortlisted ? 'shortlisted' : 'under_review';
  if (status === 'interview') return 'interview';
  if (status === 'accepted') return 'accepted';
  if (status === 'declined') return 'rejected';
  if (status === 'withdrawn') return 'withdrawn';
  return 'received';
}

function stageToDbStatus(stage: HiringPipelineStage): { status: string; shortlisted: number } {
  switch (stage) {
    case 'received':
      return { status: 'submitted', shortlisted: 0 };
    case 'under_review':
      return { status: 'reviewing', shortlisted: 0 };
    case 'shortlisted':
      return { status: 'reviewing', shortlisted: 1 };
    case 'interview':
      return { status: 'interview', shortlisted: 0 };
    case 'assessment':
      return { status: 'interview', shortlisted: 1 };
    case 'offer':
      return { status: 'interview', shortlisted: 1 };
    case 'accepted':
      return { status: 'accepted', shortlisted: 1 };
    case 'rejected':
      return { status: 'declined', shortlisted: 0 };
    case 'withdrawn':
      return { status: 'withdrawn', shortlisted: 0 };
  }
}

function mapOpportunityJobRow(row: Record<string, unknown>) {
  const eligibilityMeta = safeJsonParse<Record<string, unknown> | null>(
    typeof row.eligibility === 'string' && row.eligibility.trim().startsWith('{') ? row.eligibility : null,
    null,
  );
  return {
    id: String(row.id),
    organizationId: row.organization_id ? String(row.organization_id) : null,
    organizationName: String(row.org_name ?? eligibilityMeta?.organizationName ?? 'Independent Team'),
    ownerUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    title: String(row.title),
    roleTitle: String(row.role_title ?? row.title),
    opportunityType: String(eligibilityMeta?.opportunityType ?? 'full_time') as EmploymentOpportunityType,
    location: String(eligibilityMeta?.location ?? (row.availability_expectation || 'Remote')),
    remoteEligible: eligibilityMeta ? Boolean(eligibilityMeta.remoteEligible) : true,
    compensationType: String(row.compensation_type ?? 'paid'),
    compensationSummary: String(row.compensation_summary ?? ''),
    description: String(row.description ?? ''),
    requiredSkills: safeJsonParse<string[]>(String(row.required_skills_json ?? '[]'), []),
    status: String(row.status) === 'published' ? 'open' : String(row.status),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapApplicationRow(row: Record<string, unknown>) {
  const dbStatus = String(row.status ?? 'submitted');
  const shortlisted = Number(row.shortlisted ?? 0);
  return {
    id: String(row.id),
    jobId: String(row.opportunity_id),
    jobTitle: row.job_title ? String(row.job_title) : undefined,
    applicantUserId: String(row.applicant_user_id),
    applicantUsername: row.applicant_username ? String(row.applicant_username) : undefined,
    applicantDisplayName: row.applicant_display_name ? String(row.applicant_display_name) : undefined,
    coverNote: String(row.cover_note ?? ''),
    evidenceSummary: String(row.evidence_summary ?? ''),
    stage: dbStatusToStage(dbStatus, shortlisted),
    dbStatus,
    shortlisted: Boolean(shortlisted),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

async function isOrgRecruiterOrAdmin(db: D1Database, organizationId: string, user: UserRow): Promise<boolean> {
  if (isAdminOrMod(user)) return true;
  const member = await db
    .prepare(
      `SELECT role FROM organization_members
       WHERE organization_id = ? AND user_id = ? AND status = 'active' AND role IN ('owner', 'admin')`,
    )
    .bind(organizationId, user.id)
    .first<{ role: string }>();
  if (member) return true;
  const recruiter = await db
    .prepare(
      `SELECT permission_level FROM hiring_recruiters
       WHERE organization_id = ? AND user_id = ?`,
    )
    .bind(organizationId, user.id)
    .first<{ permission_level: string }>();
  return Boolean(recruiter);
}

async function ensurePersonalHiringOrg(db: D1Database, user: UserRow, now: string): Promise<string> {
  const orgId = `hiring-ws-${user.id}`;
  const existing = await db.prepare('SELECT id FROM organizations WHERE id = ?').bind(orgId).first<{ id: string }>();
  if (existing) return existing.id;
  const slug = `hiring-${normalizeSlug(user.username || 'team')}-${user.id.slice(0, 6)}`.slice(0, 80);
  await db
    .prepare(
      `INSERT OR IGNORE INTO organizations (
        id, slug, name, org_type, description, website_url, visibility, onboarding_guide,
        created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, 'engineering_team', ?, NULL, 'private', '', ?, ?, ?)`,
    )
    .bind(orgId, slug, `${user.display_name || user.username} Hiring`, 'Private hiring workspace', user.id, now, now)
    .run();
  await db
    .prepare(
      `INSERT OR IGNORE INTO organization_members (id, organization_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, 'owner', 'active', ?)`,
    )
    .bind(`omem-${crypto.randomUUID()}`, orgId, user.id, now)
    .run();
  return orgId;
}

async function canManageJob(db: D1Database, job: Record<string, unknown>, user: UserRow): Promise<boolean> {
  if (isAdminOrMod(user)) return true;
  if (job.created_by_user_id && String(job.created_by_user_id) === user.id) return true;
  if (job.organization_id) {
    return isOrgRecruiterOrAdmin(db, String(job.organization_id), user);
  }
  return false;
}

async function isEligibleForMarketplace(db: D1Database, userId: string): Promise<{ eligible: boolean; reason?: string }> {
  const row = await db
    .prepare(
      `SELECT is_adult_18_plus, jurisdiction_country, accepted_marketplace_terms
       FROM user_eligibility_declarations WHERE user_id = ?`,
    )
    .bind(userId)
    .first<Record<string, unknown>>();
  return checkMarketplaceEligibility(
    row
      ? {
          isAdult18Plus: Boolean(row.is_adult_18_plus),
          jurisdictionCountry: String(row.jurisdiction_country ?? ''),
          acceptedMarketplaceTerms: Boolean(row.accepted_marketplace_terms),
        }
      : null,
  );
}

async function fetchOfficialCodeforcesProfile(
  handle: string,
): Promise<{ handle: string; rating?: number; rank?: string } | { error: string }> {
  const cleanHandle = handle.trim().replace(/^@+/, '');
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(cleanHandle)) {
    return { error: 'Invalid Codeforces handle.' };
  }
  const url = `https://codeforces.com/api/user.info?handles=${encodeURIComponent(cleanHandle)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { error: `Codeforces API returned HTTP ${resp.status}.` };
    }
    const payload = (await resp.json()) as {
      status?: string;
      comment?: string;
      result?: Array<{ handle?: string; rating?: number; rank?: string }>;
    };
    if (payload.status !== 'OK' || !Array.isArray(payload.result) || !payload.result[0]) {
      return { error: payload.comment || 'Codeforces profile not found.' };
    }
    const info = payload.result[0];
    return {
      handle: String(info.handle ?? cleanHandle),
      rating: typeof info.rating === 'number' ? info.rating : undefined,
      rank: typeof info.rank === 'string' ? info.rank : undefined,
    };
  } catch {
    return { error: 'Could not reach the official Codeforces API right now.' };
  } finally {
    clearTimeout(timeout);
  }
}

async function hydrateContracts(db: D1Database, contractRows: Array<Record<string, unknown>>, viewerId: string | null) {
  if (contractRows.length === 0) return [];
  const ids = contractRows.map((c) => String(c.id));
  const placeholders = ids.map(() => '?').join(', ');

  const [msRes, appRes] = await Promise.all([
    db
      .prepare(`SELECT * FROM contract_milestones WHERE contract_id IN (${placeholders}) ORDER BY created_at ASC`)
      .bind(...ids)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT a.*, u.username AS applicant_username, u.display_name AS applicant_display_name
         FROM contract_applications a
         LEFT JOIN users u ON u.id = a.applicant_user_id
         WHERE a.contract_id IN (${placeholders})
         ORDER BY a.created_at DESC`,
      )
      .bind(...ids)
      .all<Record<string, unknown>>(),
  ]);

  const msByContract = new Map<string, Array<Record<string, unknown>>>();
  for (const m of msRes.results ?? []) {
    const cid = String(m.contract_id);
    const list = msByContract.get(cid) ?? [];
    list.push({
      id: String(m.id),
      title: String(m.title),
      deliverableNote: String(m.deliverable_note ?? ''),
      amountCents: Number(m.amount_cents ?? 0),
      dueDate: m.due_date ? String(m.due_date) : null,
      status: String(m.status),
      createdAt: String(m.created_at),
    });
    msByContract.set(cid, list);
  }

  const appsByContract = new Map<string, Array<Record<string, unknown>>>();
  for (const a of appRes.results ?? []) {
    const cid = String(a.contract_id);
    const list = appsByContract.get(cid) ?? [];
    list.push({
      id: String(a.id),
      applicantUserId: String(a.applicant_user_id),
      applicantUsername: a.applicant_username ? String(a.applicant_username) : undefined,
      applicantDisplayName: a.applicant_display_name ? String(a.applicant_display_name) : undefined,
      proposal: String(a.proposal ?? ''),
      proposedBudgetCents: Number(a.proposed_budget_cents ?? 0),
      status: String(a.status),
      createdAt: String(a.created_at),
    });
    appsByContract.set(cid, list);
  }

  return contractRows.map((c) => {
    const cid = String(c.id);
    const clientUserId = String(c.client_user_id);
    const allApps = appsByContract.get(cid) ?? [];
    // Protect proposal privacy: clients see all proposals; applicants see only their own; public sees count only
    const visibleApps =
      viewerId === clientUserId
        ? allApps
        : viewerId
          ? allApps.filter((a) => String(a.applicantUserId) === viewerId)
          : [];
    return {
      id: cid,
      clientUserId,
      clientUsername: c.client_username ? String(c.client_username) : undefined,
      clientDisplayName: c.client_display_name ? String(c.client_display_name) : undefined,
      organizationId: c.organization_id ? String(c.organization_id) : null,
      projectSlug: c.project_slug ? String(c.project_slug) : null,
      title: String(c.title),
      scopeSummary: String(c.scope_summary ?? ''),
      deliverables: safeJsonParse<string[]>(String(c.deliverables_json ?? '[]'), []),
      requiredSkills: safeJsonParse<string[]>(String(c.required_skills_json ?? '[]'), []),
      budgetCents: Number(c.budget_cents ?? 0),
      currency: String(c.currency ?? 'USD'),
      durationLabel: String(c.duration_label ?? ''),
      status: String(c.status),
      awardedUserId: c.awarded_user_id ? String(c.awarded_user_id) : null,
      milestones: msByContract.get(cid) ?? [],
      applicationsCount: allApps.length,
      applications: visibleApps,
      createdAt: String(c.created_at),
      updatedAt: String(c.updated_at),
    };
  });
}

async function resolveOptionalUser(getOptionalUser?: GetOptionalUserFn): Promise<UserRow | null> {
  if (!getOptionalUser) return null;
  try {
    return await getOptionalUser();
  } catch {
    return null;
  }
}

export async function handleV4HiringAchievementsRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser?: GetOptionalUserFn,
): Promise<Response | null> {
  // --- PUBLIC CASE STUDY LOOKUP ---
  const csMatch = pathname.match(/^\/api\/case-studies\/([^/]+)\/([^/]+)$/);
  if (csMatch && method === 'GET') {
    const username = decodeURIComponent(csMatch[1]).trim().toLowerCase();
    const slug = decodeURIComponent(csMatch[2]).trim().toLowerCase();
    try {
      const target = await env.DB.prepare(
        `SELECT id, username, display_name, avatar_url, bio, location, github_url, availability, skills_json, interests_json, created_at
         FROM users WHERE LOWER(username) = ? AND deactivated_at IS NULL`,
      )
        .bind(username)
        .first<Record<string, unknown>>();
      if (!target) {
        return jsonResponse({ error: 'Developer not found.' }, 404, request, env);
      }
      const row = await env.DB.prepare(
        `SELECT * FROM portfolio_case_studies WHERE user_id = ? AND LOWER(slug) = ?`,
      )
        .bind(String(target.id), slug)
        .first<Record<string, unknown>>();
      const viewer = await resolveOptionalUser(getOptionalUser);
      if (
        !row ||
        (!Boolean(row.is_public) && viewer?.id !== String(target.id) && !(viewer && isAdminOrMod(viewer)))
      ) {
        return jsonResponse({ error: 'Case study not found.' }, 404, request, env);
      }
      return jsonResponse(
        {
          caseStudy: mapCaseStudyRow(row),
          author: {
            id: String(target.id),
            username: String(target.username),
            displayName: String(target.display_name),
            avatarUrl: target.avatar_url ? String(target.avatar_url) : null,
            bio: String(target.bio ?? ''),
            location: String(target.location ?? ''),
            githubUrl: target.github_url ? String(target.github_url) : null,
            availability: String(target.availability ?? 'open'),
            skills: safeJsonParse<string[]>(String(target.skills_json ?? '[]'), []),
            interests: safeJsonParse<string[]>(String(target.interests_json ?? '[]'), []),
            createdAt: String(target.created_at),
          },
        },
        200,
        request,
        env,
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- EXTERNAL ACHIEVEMENTS ---
  if (pathname === '/api/achievements/me' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const [conns, achs] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM external_provider_connections WHERE user_id = ? ORDER BY updated_at DESC`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT * FROM external_achievements WHERE user_id = ? ORDER BY updated_at DESC`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
      ]);
      return jsonResponse(
        {
          connections: (conns.results ?? []).map(mapConnectionRow),
          achievements: (achs.results ?? []).map(mapAchievementRow),
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const achUserMatch = pathname.match(/^\/api\/achievements\/user\/([^/]+)$/);
  if (achUserMatch && method === 'GET') {
    const username = decodeURIComponent(achUserMatch[1]).trim().toLowerCase();
    try {
      const target = await env.DB.prepare(
        `SELECT id FROM users WHERE LOWER(username) = ? AND deactivated_at IS NULL`,
      )
        .bind(username)
        .first<{ id: string }>();
      if (!target) {
        return jsonResponse({ error: 'Developer not found.' }, 404, request, env);
      }
      const achs = await env.DB.prepare(
        `SELECT * FROM external_achievements WHERE user_id = ? AND is_public = 1 ORDER BY updated_at DESC`,
      )
        .bind(target.id)
        .all<Record<string, unknown>>();
      return jsonResponse(
        { achievements: (achs.results ?? []).map(mapAchievementRow) },
        200,
        request,
        env,
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/achievements/connect' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const providerId = String(body.data.providerId ?? '').trim().toLowerCase();
    const externalHandle = String(body.data.externalHandle ?? '').trim().replace(/^@+/, '');
    const spec = findProviderSpec(providerId);
    if (!spec) {
      return jsonResponse({ error: 'Unsupported achievement provider.' }, 400, request, env, { noStore: true });
    }
    const profileUrl = buildProviderProfileUrl(providerId, externalHandle);
    if (!profileUrl) {
      return jsonResponse(
        { error: 'Enter a valid username or handle (letters, numbers, dot, underscore, hyphen).' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const now = new Date().toISOString();
    try {
      const existing = await env.DB.prepare(
        `SELECT * FROM external_provider_connections WHERE user_id = ? AND provider_id = ?`,
      )
        .bind(auth.user.id, providerId)
        .first<Record<string, unknown>>();

      let connId: string;
      const scopes = spec.integrationMode === 'oauth_supported' ? ['read:public_profile'] : [];
      if (existing) {
        connId = String(existing.id);
        await env.DB.prepare(
          `UPDATE external_provider_connections
           SET external_handle = ?, profile_url = ?, connection_status = 'connected',
               granted_scopes_json = ?, last_error = NULL, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        )
          .bind(externalHandle, profileUrl, JSON.stringify(scopes), now, connId, auth.user.id)
          .run();
      } else {
        connId = `pconn-${crypto.randomUUID()}`;
        await env.DB.prepare(
          `INSERT INTO external_provider_connections (
            id, user_id, provider_id, external_handle, profile_url, integration_mode,
            connection_status, granted_scopes_json, token_ref, last_synced_at, last_error,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, NULL, NULL, NULL, ?, ?)`,
        )
          .bind(
            connId,
            auth.user.id,
            providerId,
            externalHandle,
            profileUrl,
            spec.integrationMode,
            JSON.stringify(scopes),
            now,
            now,
          )
          .run();
      }

      // Honest publicly_linked connection entry (never fabricates provider_verified metrics)
      const extId = `profile-${externalHandle.toLowerCase()}`;
      const existingAch = await env.DB.prepare(
        `SELECT * FROM external_achievements WHERE user_id = ? AND provider_id = ? AND external_id = ?`,
      )
        .bind(auth.user.id, providerId, extId)
        .first<Record<string, unknown>>();

      const syncedAchievements: Array<Record<string, unknown>> = [];
      if (!existingAch) {
        const achId = `ach-${crypto.randomUUID()}`;
        await env.DB.prepare(
          `INSERT INTO external_achievements (
            id, user_id, connection_id, provider_id, external_id, external_handle,
            title, metric_label, metric_value, award_or_rank, evidence_url,
            verification_status, verification_method, is_public, last_synced_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Profile link', ?, NULL, ?, 'publicly_linked', 'public_profile_link', 1, NULL, ?, ?)`,
        )
          .bind(
            achId,
            auth.user.id,
            connId,
            providerId,
            extId,
            externalHandle,
            `${spec.name} Public Profile`,
            `@${externalHandle}`,
            profileUrl,
            now,
            now,
          )
          .run();
        const createdAch = await env.DB.prepare('SELECT * FROM external_achievements WHERE id = ?')
          .bind(achId)
          .first<Record<string, unknown>>();
        if (createdAch) syncedAchievements.push(mapAchievementRow(createdAch));
      }

      const connRow = await env.DB.prepare('SELECT * FROM external_provider_connections WHERE id = ?')
        .bind(connId)
        .first<Record<string, unknown>>();

      return jsonResponse(
        {
          connection: connRow ? mapConnectionRow(connRow) : null,
          syncedAchievements,
          restrictionNote: spec.restrictionNote,
        },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const connSyncMatch = pathname.match(/^\/api\/achievements\/connections\/([^/]+)\/sync$/);
  if (connSyncMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const connId = decodeURIComponent(connSyncMatch[1]);
    try {
      const conn = await env.DB.prepare(
        `SELECT * FROM external_provider_connections WHERE id = ? AND user_id = ?`,
      )
        .bind(connId, auth.user.id)
        .first<Record<string, unknown>>();
      if (!conn) {
        return jsonResponse({ error: 'Provider connection not found.' }, 404, request, env, { noStore: true });
      }
      const providerId = String(conn.provider_id);
      const spec = findProviderSpec(providerId);
      if (providerId === 'codeforces') {
        const cf = await fetchOfficialCodeforcesProfile(String(conn.external_handle));
        const now = new Date().toISOString();
        if ('error' in cf) {
          await env.DB.prepare(
            `UPDATE external_provider_connections SET connection_status = 'sync_error', last_error = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
            .bind(cf.error, now, connId, auth.user.id)
            .run();
          const updatedConn = await env.DB.prepare('SELECT * FROM external_provider_connections WHERE id = ?')
            .bind(connId)
            .first<Record<string, unknown>>();
          return jsonResponse(
            { error: cf.error, connection: updatedConn ? mapConnectionRow(updatedConn) : null },
            502,
            request,
            env,
            { noStore: true },
          );
        }

        await env.DB.prepare(
          `UPDATE external_provider_connections
           SET connection_status = 'connected', last_error = NULL, last_synced_at = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        )
          .bind(now, now, connId, auth.user.id)
          .run();

        const extId = `cf-rating-${cf.handle.toLowerCase()}`;
        const existingAch = await env.DB.prepare(
          `SELECT id FROM external_achievements WHERE user_id = ? AND provider_id = 'codeforces' AND external_id = ?`,
        )
          .bind(auth.user.id, extId)
          .first<{ id: string }>();
        const metricVal = cf.rating !== undefined ? String(cf.rating) : 'Unrated';
        if (existingAch) {
          await env.DB.prepare(
            `UPDATE external_achievements
             SET metric_label = 'Current rating', metric_value = ?, award_or_rank = ?,
                 verification_status = 'provider_verified', verification_method = 'codeforces_official_public_api',
                 last_synced_at = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
            .bind(metricVal, cf.rank ?? null, now, now, existingAch.id, auth.user.id)
            .run();
        } else {
          await env.DB.prepare(
            `INSERT INTO external_achievements (
              id, user_id, connection_id, provider_id, external_id, external_handle,
              title, metric_label, metric_value, award_or_rank, evidence_url,
              verification_status, verification_method, is_public, last_synced_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'codeforces', ?, ?, 'Codeforces Rating Profile', 'Current rating', ?, ?, ?, 'provider_verified', 'codeforces_official_public_api', 1, ?, ?, ?)`,
          )
            .bind(
              `ach-${crypto.randomUUID()}`,
              auth.user.id,
              connId,
              extId,
              cf.handle,
              metricVal,
              cf.rank ?? null,
              String(conn.profile_url),
              now,
              now,
              now,
            )
            .run();
        }
        const updatedConn = await env.DB.prepare('SELECT * FROM external_provider_connections WHERE id = ?')
          .bind(connId)
          .first<Record<string, unknown>>();
        return jsonResponse(
          { connection: updatedConn ? mapConnectionRow(updatedConn) : null, synced: true },
          200,
          request,
          env,
          { noStore: true },
        );
      }
      return jsonResponse(
        {
          error: spec?.restrictionNote ?? 'Automated synchronization is not enabled for this provider.',
          status: 'sync_unavailable',
        },
        501,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const connDelMatch = pathname.match(/^\/api\/achievements\/connections\/([^/]+)$/);
  if (connDelMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const connId = decodeURIComponent(connDelMatch[1]);
    try {
      const conn = await env.DB.prepare(
        `SELECT id FROM external_provider_connections WHERE id = ? AND user_id = ?`,
      )
        .bind(connId, auth.user.id)
        .first<{ id: string }>();
      if (!conn) {
        return jsonResponse({ error: 'Provider connection not found.' }, 404, request, env, { noStore: true });
      }
      const achCount = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM external_achievements WHERE connection_id = ? AND user_id = ?`,
      )
        .bind(connId, auth.user.id)
        .first<{ cnt: number }>();
      await env.DB.prepare(`DELETE FROM external_achievements WHERE connection_id = ? AND user_id = ?`)
        .bind(connId, auth.user.id)
        .run();
      await env.DB.prepare(`DELETE FROM external_provider_connections WHERE id = ? AND user_id = ?`)
        .bind(connId, auth.user.id)
        .run();
      return jsonResponse({ ok: true, deletedAchievements: Number(achCount?.cnt ?? 0) }, 200, request, env, {
        noStore: true,
      });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/achievements' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const providerId = String(body.data.providerId ?? '').trim().toLowerCase();
    const spec = findProviderSpec(providerId);
    if (!spec) {
      return jsonResponse({ error: 'Select a valid provider from the registry.' }, 400, request, env, { noStore: true });
    }
    const title = String(body.data.title ?? '').trim().slice(0, 140);
    const externalHandle = String(body.data.externalHandle ?? '').trim().slice(0, 80);
    const metricLabel = String(body.data.metricLabel ?? '').trim().slice(0, 60);
    const metricValue = String(body.data.metricValue ?? '').trim().slice(0, 80);
    const awardOrRank = body.data.awardOrRank ? String(body.data.awardOrRank).trim().slice(0, 60) : null;
    const urlCheck = sanitizeHttpUrl(body.data.evidenceUrl);
    if (!urlCheck.ok) {
      return jsonResponse({ error: urlCheck.error }, 400, request, env, { noStore: true });
    }
    const requestedStatus = String(
      body.data.verificationStatus ?? (urlCheck.value ? 'publicly_linked' : 'self_reported'),
    ) as AchievementVerificationStatus;
    if (!canUserSetVerificationStatus(requestedStatus)) {
      return jsonResponse(
        { error: 'Users cannot self-assign provider_verified or evidence_verified status.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    if (title.length < 3 || !externalHandle) {
      return jsonResponse({ error: 'Provide an achievement title and username/handle.' }, 400, request, env, {
        noStore: true,
      });
    }

    const now = new Date().toISOString();
    const achId = `ach-${crypto.randomUUID()}`;
    const extId = `manual-${crypto.randomUUID().slice(0, 8)}`;
    const verificationStatus: AchievementVerificationStatus = urlCheck.value ? 'publicly_linked' : 'self_reported';
    const isPublic = body.data.isPublic === false ? 0 : 1;

    try {
      await env.DB.prepare(
        `INSERT INTO external_achievements (
          id, user_id, connection_id, provider_id, external_id, external_handle,
          title, metric_label, metric_value, award_or_rank, evidence_url,
          verification_status, verification_method, is_public, last_synced_at, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'user_submitted', ?, NULL, ?, ?)`,
      )
        .bind(
          achId,
          auth.user.id,
          providerId,
          extId,
          externalHandle,
          title,
          metricLabel,
          metricValue,
          awardOrRank,
          urlCheck.value,
          verificationStatus,
          isPublic,
          now,
          now,
        )
        .run();
      const row = await env.DB.prepare('SELECT * FROM external_achievements WHERE id = ?')
        .bind(achId)
        .first<Record<string, unknown>>();
      return jsonResponse(
        { achievement: row ? mapAchievementRow(row) : null },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const achVisMatch = pathname.match(/^\/api\/achievements\/([^/]+)\/visibility$/);
  if (achVisMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const achId = decodeURIComponent(achVisMatch[1]);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });
    const now = new Date().toISOString();
    try {
      const existing = await env.DB.prepare(
        `SELECT id FROM external_achievements WHERE id = ? AND user_id = ?`,
      )
        .bind(achId, auth.user.id)
        .first<{ id: string }>();
      if (!existing) {
        return jsonResponse({ error: 'Achievement not found.' }, 404, request, env, { noStore: true });
      }
      await env.DB.prepare(`UPDATE external_achievements SET is_public = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
        .bind(body.data.isPublic ? 1 : 0, now, achId, auth.user.id)
        .run();
      const row = await env.DB.prepare('SELECT * FROM external_achievements WHERE id = ?')
        .bind(achId)
        .first<Record<string, unknown>>();
      return jsonResponse(
        { achievement: row ? mapAchievementRow(row) : null },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/admin/achievements/pending' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, {
        noStore: true,
      });
    }
    try {
      const rows = await env.DB.prepare(
        `SELECT * FROM external_achievements
         WHERE verification_status IN ('publicly_linked', 'self_reported')
         ORDER BY updated_at DESC`,
      ).all<Record<string, unknown>>();
      return jsonResponse(
        { achievements: (rows.results ?? []).map(mapAchievementRow) },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const adminAchVerifyMatch = pathname.match(/^\/api\/admin\/achievements\/([^/]+)\/verify$/);
  if (adminAchVerifyMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) {
      return jsonResponse({ error: 'Moderator or administrator access is required.' }, 403, request, env, {
        noStore: true,
      });
    }
    const achId = decodeURIComponent(adminAchVerifyMatch[1]);
    try {
      const existing = await env.DB.prepare('SELECT * FROM external_achievements WHERE id = ?')
        .bind(achId)
        .first<Record<string, unknown>>();
      if (!existing) {
        return jsonResponse({ error: 'Achievement not found.' }, 404, request, env, { noStore: true });
      }
      if (!existing.evidence_url) {
        return jsonResponse(
          { error: 'An evidence URL is required before marking an achievement evidence-verified.' },
          400,
          request,
          env,
          { noStore: true },
        );
      }
      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE external_achievements
         SET verification_status = 'evidence_verified', verification_method = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(`moderator_review:${auth.user.username}`, now, achId)
        .run();
      const updated = await env.DB.prepare('SELECT * FROM external_achievements WHERE id = ?')
        .bind(achId)
        .first<Record<string, unknown>>();
      return jsonResponse(
        { achievement: updated ? mapAchievementRow(updated) : null },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- HIRING PRIVACY & RECRUITER BLOCKS ---
  if (pathname === '/api/hiring/privacy' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const row = await env.DB.prepare('SELECT * FROM recruiter_access_controls WHERE user_id = ?')
        .bind(auth.user.id)
        .first<Record<string, unknown>>();
      return jsonResponse(
        {
          controls: row
            ? {
                userId: String(row.user_id),
                discoverableToRecruiters: Boolean(row.discoverable_to_recruiters),
                allowContactRequests: Boolean(row.allow_contact_requests),
                allowedSections: safeJsonParse<string[]>(
                  String(row.allowed_sections_json ?? '[]'),
                  DEFAULT_ALLOWED_SECTIONS,
                ),
                preferredOpportunityTypes: safeJsonParse<string[]>(
                  String(row.preferred_opportunity_types_json ?? '[]'),
                  [],
                ),
                updatedAt: String(row.updated_at),
              }
            : {
                userId: auth.user.id,
                discoverableToRecruiters: false,
                allowContactRequests: true,
                allowedSections: DEFAULT_ALLOWED_SECTIONS,
                preferredOpportunityTypes: [],
                updatedAt: new Date().toISOString(),
              },
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/hiring/privacy' && method === 'PUT') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const discoverable = body.data.discoverableToRecruiters ? 1 : 0;
    const allowContact = body.data.allowContactRequests === false ? 0 : 1;
    const allowedSections = Array.isArray(body.data.allowedSections)
      ? sanitizeStringArray(body.data.allowedSections, 10, 40)
      : DEFAULT_ALLOWED_SECTIONS;
    const preferredTypes = Array.isArray(body.data.preferredOpportunityTypes)
      ? body.data.preferredOpportunityTypes
          .map((t) => String(t))
          .filter((t): t is EmploymentOpportunityType => t in EMPLOYMENT_TYPE_LABELS)
          .slice(0, 8)
      : [];
    const now = new Date().toISOString();

    try {
      await env.DB.prepare(
        `INSERT INTO recruiter_access_controls (
          user_id, discoverable_to_recruiters, allow_contact_requests,
          allowed_sections_json, preferred_opportunity_types_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          discoverable_to_recruiters = excluded.discoverable_to_recruiters,
          allow_contact_requests = excluded.allow_contact_requests,
          allowed_sections_json = excluded.allowed_sections_json,
          preferred_opportunity_types_json = excluded.preferred_opportunity_types_json,
          updated_at = excluded.updated_at`,
      )
        .bind(
          auth.user.id,
          discoverable,
          allowContact,
          JSON.stringify(allowedSections),
          JSON.stringify(preferredTypes),
          now,
        )
        .run();

      return jsonResponse(
        {
          controls: {
            userId: auth.user.id,
            discoverableToRecruiters: Boolean(discoverable),
            allowContactRequests: Boolean(allowContact),
            allowedSections,
            preferredOpportunityTypes: preferredTypes,
            updatedAt: now,
          },
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/hiring/blocked-recruiters' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const rows = await env.DB.prepare(
        `SELECT rb.*, u.username AS blocked_username, o.slug AS blocked_org_slug, o.name AS blocked_org_name
         FROM recruiter_blocks rb
         LEFT JOIN users u ON u.id = rb.blocked_user_id
         LEFT JOIN organizations o ON o.id = rb.blocked_org_id
         WHERE rb.developer_user_id = ?
         ORDER BY rb.created_at DESC`,
      )
        .bind(auth.user.id)
        .all<Record<string, unknown>>();
      return jsonResponse(
        {
          blocks: (rows.results ?? []).map((b) => ({
            id: String(b.id),
            developerUserId: String(b.developer_user_id),
            blockedUserId: b.blocked_user_id ? String(b.blocked_user_id) : null,
            blockedUsername: b.blocked_username ? String(b.blocked_username) : null,
            blockedOrgId: b.blocked_org_id ? String(b.blocked_org_id) : null,
            blockedOrgSlug: b.blocked_org_slug ? String(b.blocked_org_slug) : null,
            blockedOrgName: b.blocked_org_name ? String(b.blocked_org_name) : null,
            reason: String(b.reason ?? ''),
            createdAt: String(b.created_at),
          })),
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/hiring/blocked-recruiters' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const username = String(body.data.username ?? '').trim().toLowerCase();
    const orgIdOrSlug = String(body.data.organizationId ?? body.data.orgSlug ?? '').trim();
    const reason = String(body.data.reason ?? '').trim().slice(0, 300);

    if (!username && !orgIdOrSlug) {
      return jsonResponse({ error: 'Provide a recruiter username or organization to block.' }, 400, request, env, {
        noStore: true,
      });
    }
    if (username && username === auth.user.username.toLowerCase()) {
      return jsonResponse({ error: 'You cannot block your own account.' }, 400, request, env, { noStore: true });
    }

    try {
      let blockedUserId: string | null = null;
      let blockedUsername: string | null = null;
      let blockedOrgId: string | null = null;

      if (username) {
        const targetUser = await env.DB.prepare('SELECT id, username FROM users WHERE LOWER(username) = ?')
          .bind(username)
          .first<{ id: string; username: string }>();
        if (!targetUser) {
          return jsonResponse({ error: 'Account to block was not found.' }, 404, request, env, { noStore: true });
        }
        blockedUserId = targetUser.id;
        blockedUsername = targetUser.username;
      }

      if (orgIdOrSlug) {
        const targetOrg = await env.DB.prepare(
          'SELECT id FROM organizations WHERE id = ? OR LOWER(slug) = LOWER(?)',
        )
          .bind(orgIdOrSlug, orgIdOrSlug)
          .first<{ id: string }>();
        if (!targetOrg) {
          return jsonResponse({ error: 'Organization to block was not found.' }, 404, request, env, { noStore: true });
        }
        blockedOrgId = targetOrg.id;
      }

      const existing = await env.DB.prepare(
        `SELECT * FROM recruiter_blocks
         WHERE developer_user_id = ?
           AND ((? IS NOT NULL AND blocked_user_id = ?) OR (? IS NOT NULL AND blocked_org_id = ?))`,
      )
        .bind(auth.user.id, blockedUserId, blockedUserId, blockedOrgId, blockedOrgId)
        .first<Record<string, unknown>>();
      if (existing) {
        return jsonResponse(
          {
            block: {
              id: String(existing.id),
              developerUserId: auth.user.id,
              blockedUserId,
              blockedUsername,
              blockedOrgId,
              reason: String(existing.reason ?? ''),
              createdAt: String(existing.created_at),
            },
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const id = `rblk-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO recruiter_blocks (id, developer_user_id, blocked_user_id, blocked_org_id, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, auth.user.id, blockedUserId, blockedOrgId, reason, now)
        .run();

      return jsonResponse(
        {
          block: {
            id,
            developerUserId: auth.user.id,
            blockedUserId,
            blockedUsername,
            blockedOrgId,
            reason,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const blockDelMatch = pathname.match(/^\/api\/hiring\/blocked-recruiters\/([^/]+)$/);
  if (blockDelMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const blockId = decodeURIComponent(blockDelMatch[1]);
    try {
      const existing = await env.DB.prepare(
        'SELECT id FROM recruiter_blocks WHERE id = ? AND developer_user_id = ?',
      )
        .bind(blockId, auth.user.id)
        .first<{ id: string }>();
      if (!existing) {
        return jsonResponse({ error: 'Block record not found.' }, 404, request, env, { noStore: true });
      }
      await env.DB.prepare('DELETE FROM recruiter_blocks WHERE id = ? AND developer_user_id = ?')
        .bind(blockId, auth.user.id)
        .run();
      return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- HIRING JOBS & APPLICATIONS (backed by opportunities + opportunity_applications) ---
  if (pathname === '/api/hiring/jobs' && method === 'GET') {
    const url = new URL(request.url);
    const typeFilter = (url.searchParams.get('type') ?? 'all').trim();
    try {
      const rows = await env.DB.prepare(
        `SELECT o.*, org.name AS org_name
         FROM opportunities o
         LEFT JOIN organizations org ON org.id = o.organization_id
         WHERE o.status = 'published'
         ORDER BY o.created_at DESC`,
      ).all<Record<string, unknown>>();
      const jobs = (rows.results ?? [])
        .map(mapOpportunityJobRow)
        .filter((j) => typeFilter === 'all' || j.opportunityType === typeFilter);
      return jsonResponse({ jobs }, 200, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/hiring/jobs' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const organizationName = String(body.data.organizationName ?? '').trim().slice(0, 80);
    const title = String(body.data.title ?? '').trim().slice(0, 120);
    const opportunityType = String(body.data.opportunityType ?? '') as EmploymentOpportunityType;
    const location = String(body.data.location ?? 'Remote').trim().slice(0, 80) || 'Remote';
    const remoteEligible = body.data.remoteEligible === false ? false : true;
    const compensationSummary = String(body.data.compensationSummary ?? '').trim().slice(0, 160);
    const description = String(body.data.description ?? '').trim().slice(0, 3000);
    const requiredSkills = sanitizeStringArray(body.data.requiredSkills, 12, 32);
    const requestedOrgId = body.data.organizationId ? String(body.data.organizationId).trim() : null;

    if (organizationName.length < 2 && !requestedOrgId) {
      return jsonResponse({ error: 'Provide an organization name (min 2 characters).' }, 400, request, env, {
        noStore: true,
      });
    }
    if (title.length < 3) {
      return jsonResponse({ error: 'Provide a role title (min 3 characters).' }, 400, request, env, { noStore: true });
    }
    if (!VALID_OPPORTUNITY_TYPES.includes(opportunityType)) {
      return jsonResponse({ error: 'Invalid opportunity type.' }, 400, request, env, { noStore: true });
    }
    if (description.length < 15) {
      return jsonResponse({ error: 'Provide a description of at least 15 characters.' }, 400, request, env, {
        noStore: true,
      });
    }

    try {
      let orgId: string | null = null;
      let resolvedOrgName = organizationName;
      if (requestedOrgId) {
        const org = await env.DB.prepare('SELECT id, name FROM organizations WHERE id = ? OR LOWER(slug) = LOWER(?)')
          .bind(requestedOrgId, requestedOrgId)
          .first<{ id: string; name: string }>();
        if (!org) {
          return jsonResponse({ error: 'Organization not found.' }, 404, request, env, { noStore: true });
        }
        const allowed = await isOrgRecruiterOrAdmin(env.DB, org.id, auth.user);
        if (!allowed) {
          return jsonResponse(
            { error: 'Only organization admins or recruiters can post roles for this organization.' },
            403,
            request,
            env,
            { noStore: true },
          );
        }
        orgId = org.id;
        resolvedOrgName = org.name;
      }

      const id = `job-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const eligibilityMeta = JSON.stringify({
        opportunityType,
        organizationName: resolvedOrgName,
        location,
        remoteEligible,
      });

      await env.DB.prepare(
        `INSERT INTO opportunities (
          id, organization_id, project_id, created_by_user_id, title, role_title,
          compensation_type, compensation_summary, description, required_skills_json,
          eligibility, availability_expectation, deadline_date, status, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'published', ?, ?)`,
      )
        .bind(
          id,
          orgId,
          auth.user.id,
          title,
          title,
          mapOpportunityTypeToCompensation(opportunityType),
          compensationSummary,
          description,
          JSON.stringify(requiredSkills),
          eligibilityMeta,
          location,
          now,
          now,
        )
        .run();

      const row = await env.DB.prepare(
        `SELECT o.*, org.name AS org_name
         FROM opportunities o
         LEFT JOIN organizations org ON org.id = o.organization_id
         WHERE o.id = ?`,
      )
        .bind(id)
        .first<Record<string, unknown>>();
      return jsonResponse({ job: row ? mapOpportunityJobRow(row) : null }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const jobApplyMatch = pathname.match(/^\/api\/hiring\/jobs\/([^/]+)\/apply$/);
  if (jobApplyMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const jobId = decodeURIComponent(jobApplyMatch[1]);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const coverNote = String(body.data.coverNote ?? '').trim().slice(0, 3000);
    const evidenceSummary = String(body.data.evidenceSummary ?? '').trim().slice(0, 1500);
    if (coverNote.length < 10) {
      return jsonResponse({ error: 'Include a brief cover note (min 10 characters).' }, 400, request, env, {
        noStore: true,
      });
    }

    try {
      const job = await env.DB.prepare(
        `SELECT * FROM opportunities WHERE id = ? AND status = 'published'`,
      )
        .bind(jobId)
        .first<Record<string, unknown>>();
      if (!job) {
        return jsonResponse({ error: 'Job posting is not open for applications.' }, 404, request, env, {
          noStore: true,
        });
      }
      const existing = await env.DB.prepare(
        `SELECT id FROM opportunity_applications WHERE opportunity_id = ? AND applicant_user_id = ?`,
      )
        .bind(jobId, auth.user.id)
        .first<{ id: string }>();
      if (existing) {
        return jsonResponse({ error: 'You already applied to this position.' }, 409, request, env, { noStore: true });
      }
      const id = `happ-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO opportunity_applications (
          id, opportunity_id, applicant_user_id, cover_note, evidence_summary,
          status, shortlisted, reviewer_feedback, reviewed_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'submitted', 0, '', NULL, ?, ?)`,
      )
        .bind(id, jobId, auth.user.id, coverNote, evidenceSummary, now, now)
        .run();

      const appRow = await env.DB.prepare(
        `SELECT a.*, u.username AS applicant_username, u.display_name AS applicant_display_name, o.title AS job_title
         FROM opportunity_applications a
         LEFT JOIN users u ON u.id = a.applicant_user_id
         LEFT JOIN opportunities o ON o.id = a.opportunity_id
         WHERE a.id = ?`,
      )
        .bind(id)
        .first<Record<string, unknown>>();
      return jsonResponse(
        { application: appRow ? mapApplicationRow(appRow) : null },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return jsonResponse({ error: 'You already applied to this position.' }, 409, request, env, { noStore: true });
      }
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- HIRING PIPELINE & PRIVATE RECRUITER NOTES ---
  if (pathname === '/api/hiring/pipeline' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const [myJobsRes, myAppsRes, orgsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT o.*, org.name AS org_name
           FROM opportunities o
           LEFT JOIN organizations org ON org.id = o.organization_id
           WHERE o.created_by_user_id = ?
              OR o.organization_id IN (
                SELECT organization_id FROM organization_members
                WHERE user_id = ? AND status = 'active' AND role IN ('owner', 'admin')
              )
              OR o.organization_id IN (
                SELECT organization_id FROM hiring_recruiters WHERE user_id = ?
              )
           ORDER BY o.created_at DESC`,
        )
          .bind(auth.user.id, auth.user.id, auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT a.*, u.username AS applicant_username, u.display_name AS applicant_display_name, o.title AS job_title
           FROM opportunity_applications a
           LEFT JOIN users u ON u.id = a.applicant_user_id
           LEFT JOIN opportunities o ON o.id = a.opportunity_id
           WHERE a.applicant_user_id = ?
           ORDER BY a.created_at DESC`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT organization_id FROM organization_members WHERE user_id = ? AND status = 'active' AND role IN ('owner', 'admin')`,
        )
          .bind(auth.user.id)
          .all<{ organization_id: string }>(),
      ]);

      void orgsRes;
      const myJobs = (myJobsRes.results ?? []).map(mapOpportunityJobRow);
      let incomingApplications: Array<Record<string, unknown>> = [];
      if (myJobs.length > 0) {
        const jobIds = myJobs.map((j) => j.id);
        const ph = jobIds.map(() => '?').join(', ');
        const incRes = await env.DB.prepare(
          `SELECT a.*, u.username AS applicant_username, u.display_name AS applicant_display_name, o.title AS job_title
           FROM opportunity_applications a
           LEFT JOIN users u ON u.id = a.applicant_user_id
           LEFT JOIN opportunities o ON o.id = a.opportunity_id
           WHERE a.opportunity_id IN (${ph})
           ORDER BY a.created_at DESC`,
        )
          .bind(...jobIds)
          .all<Record<string, unknown>>();
        incomingApplications = (incRes.results ?? []).map(mapApplicationRow);
      }

      return jsonResponse(
        {
          myJobs,
          incomingApplications,
          myApplications: (myAppsRes.results ?? []).map(mapApplicationRow),
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const stageMatch = pathname.match(/^\/api\/hiring\/pipeline\/([^/]+)\/stage$/);
  if (stageMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const appId = decodeURIComponent(stageMatch[1]);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const nextStage = String(body.data.stage ?? '') as HiringPipelineStage;
    if (!VALID_HIRING_STAGES.includes(nextStage)) {
      return jsonResponse({ error: 'Invalid pipeline stage.' }, 400, request, env, { noStore: true });
    }

    try {
      const appRec = await env.DB.prepare('SELECT * FROM opportunity_applications WHERE id = ?')
        .bind(appId)
        .first<Record<string, unknown>>();
      if (!appRec) {
        return jsonResponse({ error: 'Application not found.' }, 404, request, env, { noStore: true });
      }
      const job = await env.DB.prepare('SELECT * FROM opportunities WHERE id = ?')
        .bind(String(appRec.opportunity_id))
        .first<Record<string, unknown>>();
      if (!job) {
        return jsonResponse({ error: 'Job posting not found.' }, 404, request, env, { noStore: true });
      }

      const now = new Date().toISOString();
      const isApplicant = String(appRec.applicant_user_id) === auth.user.id;
      if (nextStage === 'withdrawn' && isApplicant) {
        await env.DB.prepare(
          `UPDATE opportunity_applications SET status = 'withdrawn', updated_at = ? WHERE id = ?`,
        )
          .bind(now, appId)
          .run();
        const updated = await env.DB.prepare(
          `SELECT a.*, u.username AS applicant_username, u.display_name AS applicant_display_name, o.title AS job_title
           FROM opportunity_applications a
           LEFT JOIN users u ON u.id = a.applicant_user_id
           LEFT JOIN opportunities o ON o.id = a.opportunity_id
           WHERE a.id = ?`,
        )
          .bind(appId)
          .first<Record<string, unknown>>();
        return jsonResponse(
          { application: updated ? { ...mapApplicationRow(updated), stage: 'withdrawn' } : null },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const allowed = await canManageJob(env.DB, job, auth.user);
      if (!allowed) {
        return jsonResponse(
          { error: 'Only the hiring team can advance candidates in this pipeline.' },
          403,
          request,
          env,
          { noStore: true },
        );
      }

      const currentStage = dbStatusToStage(String(appRec.status), Number(appRec.shortlisted ?? 0));
      if (!canTransitionHiringStage(currentStage, nextStage)) {
        return jsonResponse(
          { error: `Cannot move application from ${currentStage} to ${nextStage}.` },
          409,
          request,
          env,
          { noStore: true },
        );
      }

      const mapped = stageToDbStatus(nextStage);
      await env.DB.prepare(
        `UPDATE opportunity_applications
         SET status = ?, shortlisted = ?, reviewed_by_user_id = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(mapped.status, mapped.shortlisted, auth.user.id, now, appId)
        .run();

      const updated = await env.DB.prepare(
        `SELECT a.*, u.username AS applicant_username, u.display_name AS applicant_display_name, o.title AS job_title
         FROM opportunity_applications a
         LEFT JOIN users u ON u.id = a.applicant_user_id
         LEFT JOIN opportunities o ON o.id = a.opportunity_id
         WHERE a.id = ?`,
      )
        .bind(appId)
        .first<Record<string, unknown>>();
      return jsonResponse(
        { application: updated ? { ...mapApplicationRow(updated), stage: nextStage } : null },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const notesMatch = pathname.match(/^\/api\/hiring\/pipeline\/([^/]+)\/notes$/);
  if (notesMatch && (method === 'GET' || method === 'POST')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const appId = decodeURIComponent(notesMatch[1]);
    try {
      const appRec = await env.DB.prepare('SELECT * FROM opportunity_applications WHERE id = ?')
        .bind(appId)
        .first<Record<string, unknown>>();
      if (!appRec) {
        return jsonResponse({ error: 'Application not found.' }, 404, request, env, { noStore: true });
      }
      const job = await env.DB.prepare('SELECT * FROM opportunities WHERE id = ?')
        .bind(String(appRec.opportunity_id))
        .first<Record<string, unknown>>();
      // Private recruiter notes are strictly inaccessible to applicants and unauthorized accounts
      if (!job || !(await canManageJob(env.DB, job, auth.user))) {
        return jsonResponse(
          { error: 'Private recruiter notes are only accessible to the hiring organization.' },
          403,
          request,
          env,
          { noStore: true },
        );
      }

      if (method === 'GET') {
        const orgId = job.organization_id ? String(job.organization_id) : `hiring-ws-${String(job.created_by_user_id)}`;
        const rows = await env.DB.prepare(
          `SELECT n.*, u.username AS author_username
           FROM hiring_pipeline_notes n
           LEFT JOIN users u ON u.id = n.author_user_id
           WHERE n.application_id = ? AND n.organization_id = ?
           ORDER BY n.created_at DESC`,
        )
          .bind(appId, orgId)
          .all<Record<string, unknown>>();
        return jsonResponse(
          {
            notes: (rows.results ?? []).map((n) => ({
              id: String(n.id),
              organizationId: String(n.organization_id),
              applicationId: String(n.application_id),
              authorUserId: String(n.author_user_id),
              authorUsername: n.author_username ? String(n.author_username) : undefined,
              noteBody: String(n.note_body),
              createdAt: String(n.created_at),
            })),
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      // POST note
      const body = await readJsonBody(request);
      if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });
      const noteBody = String(body.data.noteBody ?? '').trim().slice(0, 1500);
      if (noteBody.length < 3) {
        return jsonResponse({ error: 'Write a short internal note (min 3 characters).' }, 400, request, env, {
          noStore: true,
        });
      }
      const now = new Date().toISOString();
      const orgId = job.organization_id
        ? String(job.organization_id)
        : await ensurePersonalHiringOrg(env.DB, auth.user, now);
      const id = `hnote-${crypto.randomUUID()}`;
      await env.DB.prepare(
        `INSERT INTO hiring_pipeline_notes (id, organization_id, application_id, author_user_id, note_body, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, orgId, appId, auth.user.id, noteBody, now)
        .run();

      return jsonResponse(
        {
          note: {
            id,
            organizationId: orgId,
            applicationId: appId,
            authorUserId: auth.user.id,
            authorUsername: auth.user.username,
            noteBody,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- TALENT DISCOVERY & SHORTLISTS ---
  if (pathname === '/api/hiring/talent' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const url = new URL(request.url);
    const skillQuery = (url.searchParams.get('skill') ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const verifiedOnly = url.searchParams.get('verifiedOnly') === 'true';

    try {
      const [controlsRes, myOrgsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT rac.user_id, u.username, u.display_name, u.skills_json, u.availability,
                  COALESCE(pf.headline, '') AS headline,
                  COALESCE(pf.is_public, 1) AS portfolio_public
           FROM recruiter_access_controls rac
           INNER JOIN users u ON u.id = rac.user_id
           LEFT JOIN portfolio_profiles pf ON pf.user_id = rac.user_id
           WHERE rac.discoverable_to_recruiters = 1
             AND u.deactivated_at IS NULL
             AND COALESCE(pf.is_public, 1) = 1
             AND NOT EXISTS (
               SELECT 1 FROM recruiter_blocks rb
               WHERE rb.developer_user_id = rac.user_id
                 AND rb.blocked_user_id = ?
             )`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT organization_id FROM organization_members WHERE user_id = ? AND status = 'active'`,
        )
          .bind(auth.user.id)
          .all<{ organization_id: string }>(),
      ]);

      const myOrgIds = new Set((myOrgsRes.results ?? []).map((o) => o.organization_id));
      const candidates: Array<Record<string, unknown>> = [];

      for (const dev of controlsRes.results ?? []) {
        const devId = String(dev.user_id);
        if (myOrgIds.size > 0) {
          const ph = Array.from(myOrgIds).map(() => '?').join(', ');
          const orgBlocked = await env.DB.prepare(
            `SELECT id FROM recruiter_blocks WHERE developer_user_id = ? AND blocked_org_id IN (${ph}) LIMIT 1`,
          )
            .bind(devId, ...Array.from(myOrgIds))
            .first<{ id: string }>();
          if (orgBlocked) continue;
        }

        const [contribCnt, extAchCnt, svcCnt] = await Promise.all([
          env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM contributions WHERE user_id = ? AND verification_status = 'maintainer_approved'`,
          )
            .bind(devId)
            .first<{ cnt: number }>(),
          env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM external_achievements
             WHERE user_id = ? AND is_public = 1 AND verification_status IN ('provider_verified', 'evidence_verified')`,
          )
            .bind(devId)
            .first<{ cnt: number }>(),
          env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM service_listings WHERE seller_user_id = ? AND status = 'published'`,
          )
            .bind(devId)
            .first<{ cnt: number }>(),
        ]);

        const verifiedContributions = Number(contribCnt?.cnt ?? 0);
        const verifiedExternalAchievements = Number(extAchCnt?.cnt ?? 0);
        const activeServicesCount = Number(svcCnt?.cnt ?? 0);

        if (verifiedOnly && verifiedContributions === 0 && verifiedExternalAchievements === 0) continue;

        const devSkills = safeJsonParse<string[]>(String(dev.skills_json ?? '[]'), []);
        const matchedSkills = skillQuery.filter((sq) => devSkills.some((ds) => ds.toLowerCase().includes(sq)));
        if (skillQuery.length > 0 && matchedSkills.length === 0) continue;

        const reasons: string[] = [];
        if (matchedSkills.length > 0) reasons.push(`Matches skills: ${matchedSkills.join(', ')}`);
        if (verifiedContributions > 0) reasons.push(`${verifiedContributions} maintainer-approved contribution(s)`);
        if (verifiedExternalAchievements > 0) reasons.push(`${verifiedExternalAchievements} verified external achievement(s)`);
        if (activeServicesCount > 0) reasons.push(`Offers ${activeServicesCount} freelance service(s)`);

        candidates.push({
          username: String(dev.username),
          displayName: String(dev.display_name),
          headline: String(dev.headline ?? ''),
          skills: devSkills,
          availability: String(dev.availability ?? 'open'),
          verifiedContributions,
          verifiedExternalAchievements,
          activeServicesCount,
          matchExplanation: reasons.length > 0 ? reasons.join(' · ') : 'Opted into recruiter discovery',
        });
      }

      return jsonResponse(
        {
          candidates,
          note: 'Only public, opt-in developers who have not blocked your account or organization appear here.',
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/hiring/shortlists' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const url = new URL(request.url);
    const orgIdParam = url.searchParams.get('organizationId')?.trim() || null;
    try {
      let targetOrgId = orgIdParam;
      if (targetOrgId) {
        if (!(await isOrgRecruiterOrAdmin(env.DB, targetOrgId, auth.user))) {
          return jsonResponse({ error: 'Organization recruiter access required.' }, 403, request, env, {
            noStore: true,
          });
        }
      } else {
        targetOrgId = `hiring-ws-${auth.user.id}`;
      }
      const rows = await env.DB.prepare(
        `SELECT hs.*, u.username AS candidate_username, u.display_name AS candidate_display_name
         FROM hiring_shortlists hs
         LEFT JOIN users u ON u.id = hs.candidate_user_id
         WHERE hs.organization_id = ?
         ORDER BY hs.created_at DESC`,
      )
        .bind(targetOrgId)
        .all<Record<string, unknown>>();
      return jsonResponse(
        {
          shortlists: (rows.results ?? []).map((s) => ({
            id: String(s.id),
            organizationId: String(s.organization_id),
            candidateUserId: String(s.candidate_user_id),
            candidateUsername: s.candidate_username ? String(s.candidate_username) : undefined,
            candidateDisplayName: s.candidate_display_name ? String(s.candidate_display_name) : undefined,
            listName: String(s.list_name),
            addedByUserId: String(s.added_by_user_id),
            createdAt: String(s.created_at),
          })),
        },
        200,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/hiring/shortlists' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    const candidateUsername = String(body.data.candidateUsername ?? '').trim().toLowerCase();
    const listName = String(body.data.listName ?? 'General').trim().slice(0, 60) || 'General';
    const requestedOrgId = body.data.organizationId ? String(body.data.organizationId).trim() : null;

    try {
      const target = await env.DB.prepare(
        `SELECT id, username FROM users WHERE LOWER(username) = ? AND deactivated_at IS NULL`,
      )
        .bind(candidateUsername)
        .first<{ id: string; username: string }>();
      if (!target) {
        return jsonResponse({ error: 'Candidate not found.' }, 404, request, env, { noStore: true });
      }
      const ctrl = await env.DB.prepare(
        `SELECT discoverable_to_recruiters FROM recruiter_access_controls WHERE user_id = ?`,
      )
        .bind(target.id)
        .first<{ discoverable_to_recruiters: number }>();
      if (!ctrl || !ctrl.discoverable_to_recruiters) {
        return jsonResponse({ error: 'Candidate has not opted into recruiter discovery.' }, 403, request, env, {
          noStore: true,
        });
      }
      const now = new Date().toISOString();
      let orgId: string;
      if (requestedOrgId) {
        if (!(await isOrgRecruiterOrAdmin(env.DB, requestedOrgId, auth.user))) {
          return jsonResponse({ error: 'Organization recruiter access required.' }, 403, request, env, {
            noStore: true,
          });
        }
        orgId = requestedOrgId;
      } else {
        orgId = await ensurePersonalHiringOrg(env.DB, auth.user, now);
      }

      const blocked = await env.DB.prepare(
        `SELECT id FROM recruiter_blocks
         WHERE developer_user_id = ? AND (blocked_user_id = ? OR blocked_org_id = ?) LIMIT 1`,
      )
        .bind(target.id, auth.user.id, orgId)
        .first<{ id: string }>();
      if (blocked) {
        return jsonResponse({ error: 'You cannot shortlist this developer.' }, 403, request, env, { noStore: true });
      }

      const existing = await env.DB.prepare(
        `SELECT * FROM hiring_shortlists WHERE organization_id = ? AND candidate_user_id = ? AND list_name = ?`,
      )
        .bind(orgId, target.id, listName)
        .first<Record<string, unknown>>();
      if (existing) {
        return jsonResponse(
          {
            shortlist: {
              id: String(existing.id),
              organizationId: orgId,
              candidateUserId: target.id,
              listName,
              addedByUserId: String(existing.added_by_user_id),
              createdAt: String(existing.created_at),
            },
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      const id = `hsl-${crypto.randomUUID()}`;
      await env.DB.prepare(
        `INSERT INTO hiring_shortlists (id, organization_id, candidate_user_id, list_name, added_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, orgId, target.id, listName, auth.user.id, now)
        .run();

      return jsonResponse(
        {
          shortlist: {
            id,
            organizationId: orgId,
            candidateUserId: target.id,
            listName,
            addedByUserId: auth.user.id,
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- DISTINCT PROJECT CONTRACTS ---
  if (pathname === '/api/contracts' && method === 'GET') {
    try {
      const viewer = await resolveOptionalUser(getOptionalUser);
      const rows = await env.DB.prepare(
        `SELECT c.*, u.username AS client_username, u.display_name AS client_display_name
         FROM project_contracts c
         LEFT JOIN users u ON u.id = c.client_user_id
         WHERE c.status != 'draft' OR c.client_user_id = ?
         ORDER BY c.created_at DESC`,
      )
        .bind(viewer?.id ?? '')
        .all<Record<string, unknown>>();
      const contracts = await hydrateContracts(env.DB, rows.results ?? [], viewer?.id ?? null);
      return jsonResponse({ contracts }, 200, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/contracts' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    try {
      const elig = await isEligibleForMarketplace(env.DB, auth.user.id);
      if (!elig.eligible) {
        return jsonResponse({ error: elig.reason, code: 'eligibility_required' }, 403, request, env, {
          noStore: true,
        });
      }

      const title = String(body.data.title ?? '').trim().slice(0, 120);
      const scopeSummary = String(body.data.scopeSummary ?? '').trim().slice(0, 3000);
      const deliverables = sanitizeStringArray(body.data.deliverables, 12, 160);
      const requiredSkills = sanitizeStringArray(body.data.requiredSkills, 12, 32);
      const budgetCents = Math.round(Number(body.data.budgetCents ?? 0));
      const currency = String(body.data.currency ?? 'USD').trim().toUpperCase().slice(0, 3) || 'USD';
      const durationLabel = String(body.data.durationLabel ?? '4 weeks').trim().slice(0, 60);
      const projectSlug = body.data.projectSlug ? String(body.data.projectSlug).trim().slice(0, 80) : null;
      const organizationId = body.data.organizationId ? String(body.data.organizationId).trim() : null;

      if (title.length < 4 || scopeSummary.length < 15) {
        return jsonResponse(
          { error: 'Provide a contract title (min 4 chars) and scope summary (min 15 chars).' },
          400,
          request,
          env,
          { noStore: true },
        );
      }
      if (!Number.isFinite(budgetCents) || budgetCents < 0 || budgetCents > 100_000_000) {
        return jsonResponse({ error: 'Budget must be a valid non-negative amount.' }, 400, request, env, {
          noStore: true,
        });
      }

      if (organizationId && !(await isOrgRecruiterOrAdmin(env.DB, organizationId, auth.user))) {
        return jsonResponse({ error: 'Organization admin access required.' }, 403, request, env, { noStore: true });
      }

      const contractId = `ctr-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO project_contracts (
          id, client_user_id, organization_id, project_slug, title, scope_summary,
          deliverables_json, required_skills_json, budget_cents, currency,
          duration_label, status, awarded_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?)`,
      )
        .bind(
          contractId,
          auth.user.id,
          organizationId,
          projectSlug,
          title,
          scopeSummary,
          JSON.stringify(deliverables),
          JSON.stringify(requiredSkills),
          budgetCents,
          currency,
          durationLabel,
          now,
          now,
        )
        .run();

      const rawMilestones = Array.isArray(body.data.milestones) ? body.data.milestones.slice(0, 10) : [];
      for (const m of rawMilestones) {
        if (!m || typeof m !== 'object') continue;
        const mObj = m as Record<string, unknown>;
        const mTitle = String(mObj.title ?? '').trim().slice(0, 120);
        if (mTitle.length < 2) continue;
        const mNote = String(mObj.deliverableNote ?? '').trim().slice(0, 300);
        const mAmount = Math.max(0, Math.round(Number(mObj.amountCents ?? 0)));
        const mDue = mObj.dueDate ? String(mObj.dueDate).trim().slice(0, 32) : null;
        await env.DB.prepare(
          `INSERT INTO contract_milestones (
            id, contract_id, title, deliverable_note, amount_cents, due_date, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'planned', ?)`,
        )
          .bind(`cms-${crypto.randomUUID()}`, contractId, mTitle, mNote, mAmount, mDue, now)
          .run();
      }

      const row = await env.DB.prepare(
        `SELECT c.*, u.username AS client_username, u.display_name AS client_display_name
         FROM project_contracts c
         LEFT JOIN users u ON u.id = c.client_user_id
         WHERE c.id = ?`,
      )
        .bind(contractId)
        .first<Record<string, unknown>>();
      const [contract] = row ? await hydrateContracts(env.DB, [row], auth.user.id) : [];
      return jsonResponse({ contract }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const contractApplyMatch = pathname.match(/^\/api\/contracts\/([^/]+)\/apply$/);
  if (contractApplyMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const contractId = decodeURIComponent(contractApplyMatch[1]);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, 400, request, env, { noStore: true });

    try {
      const contract = await env.DB.prepare(
        `SELECT * FROM project_contracts WHERE id = ? AND status = 'open'`,
      )
        .bind(contractId)
        .first<Record<string, unknown>>();
      if (!contract) {
        return jsonResponse({ error: 'Project contract is not open for proposals.' }, 404, request, env, {
          noStore: true,
        });
      }
      if (String(contract.client_user_id) === auth.user.id) {
        return jsonResponse({ error: 'You cannot apply to your own contract.' }, 400, request, env, {
          noStore: true,
        });
      }
      const elig = await isEligibleForMarketplace(env.DB, auth.user.id);
      if (!elig.eligible) {
        return jsonResponse({ error: elig.reason, code: 'eligibility_required' }, 403, request, env, {
          noStore: true,
        });
      }
      const existing = await env.DB.prepare(
        `SELECT id FROM contract_applications WHERE contract_id = ? AND applicant_user_id = ?`,
      )
        .bind(contractId, auth.user.id)
        .first<{ id: string }>();
      if (existing) {
        return jsonResponse({ error: 'You already submitted a proposal.' }, 409, request, env, { noStore: true });
      }
      const proposal = String(body.data.proposal ?? '').trim().slice(0, 3000);
      if (proposal.length < 15) {
        return jsonResponse({ error: 'Provide a detailed proposal (min 15 characters).' }, 400, request, env, {
          noStore: true,
        });
      }
      const proposedBudgetCents = Math.max(
        0,
        Math.round(Number(body.data.proposedBudgetCents ?? contract.budget_cents ?? 0)),
      );
      const id = `capp-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO contract_applications (
          id, contract_id, applicant_user_id, proposal, proposed_budget_cents, status, created_at
        ) VALUES (?, ?, ?, ?, ?, 'submitted', ?)`,
      )
        .bind(id, contractId, auth.user.id, proposal, proposedBudgetCents, now)
        .run();

      return jsonResponse(
        {
          application: {
            id,
            contractId,
            applicantUserId: auth.user.id,
            applicantUsername: auth.user.username,
            proposal,
            proposedBudgetCents,
            status: 'submitted',
            createdAt: now,
          },
        },
        201,
        request,
        env,
        { noStore: true },
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return jsonResponse({ error: 'You already submitted a proposal.' }, 409, request, env, { noStore: true });
      }
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  return null;
}
