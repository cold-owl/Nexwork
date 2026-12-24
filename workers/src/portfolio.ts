/**
 * Cloudflare Workers route handler for Draftwork Developer Portfolios & Case Studies
 * backed by migration 0011_v4_professional_marketplace.sql.
 *
 * Security invariants:
 * - Never trusts client-supplied user IDs or verificationStatus values.
 * - Uses strictly parameterized D1 queries scoped to the authenticated owner on all mutations.
 * - Honors portfolio_profiles.is_public on both read and export endpoints.
 * - Never exposes private emails, password hashes, session tokens, or OAuth credentials.
 * - Falls back to 501 migration_pending ONLY when D1 genuinely reports a missing 0011 table.
 */
import { isSafeHttpUrl, slugifyProjectName } from '../../src/lib/validation.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import { getUserProfileData } from './repository.ts';
import type { D1Database, Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type GetOptionalUserFn = () => Promise<UserRow | null>;

export const DEFAULT_SECTION_ORDER = [
  'case_studies',
  'projects',
  'contributions',
  'achievements',
  'services',
  'experience',
  'education',
  'awards',
  'recommendations',
] as const;

const ALLOWED_SECTIONS = new Set<string>(DEFAULT_SECTION_ORDER);
const ALLOWED_CONTACT_PREFS = new Set(['on_platform_only', 'email_visible', 'paused']);
const ALLOWED_AWARD_KINDS = new Set(['award', 'certification']);
const ALLOWED_EMPLOYMENT_TYPES = new Set([
  'full_time',
  'part_time',
  'contract',
  'freelance',
  'open_source',
  'internship',
  'advisory',
]);

interface PortfolioProfileRow {
  user_id: string;
  headline: string;
  introduction: string;
  specialties_json: string;
  featured_project_slugs_json: string;
  pinned_contribution_ids_json: string;
  section_order_json: string;
  hidden_sections_json: string;
  contact_preferences: 'on_platform_only' | 'email_visible' | 'paused';
  is_public: number;
  updated_at: string;
}

interface CaseStudyRow {
  id: string;
  user_id: string;
  slug: string;
  title: string;
  project_slug: string | null;
  project_context: string;
  problem_statement: string;
  contribution_summary: string;
  individual_responsibilities: string;
  technologies_json: string;
  technical_approach: string;
  measurable_outcomes: string;
  collaborators_json: string;
  evidence_urls_json: string;
  media_urls_json: string;
  verification_status: string;
  is_public: number;
  is_featured: number;
  created_at: string;
  updated_at: string;
}

interface ExperienceRow {
  id: string;
  user_id: string;
  role_title: string;
  organization_name: string;
  employment_type: string;
  start_date: string;
  end_date: string | null;
  summary: string;
  is_public: number;
  created_at: string;
}

interface EducationRow {
  id: string;
  user_id: string;
  institution: string;
  program: string;
  graduation_year: string | null;
  notes: string;
  is_public: number;
  created_at: string;
}

interface AwardRow {
  id: string;
  user_id: string;
  title: string;
  issuer: string;
  issued_date: string | null;
  evidence_url: string | null;
  kind: 'award' | 'certification';
  is_public: number;
  created_at: string;
}

interface RecommendationRow {
  id: string;
  recipient_user_id: string;
  author_user_id: string;
  author_username: string;
  author_display_name: string;
  relationship: string;
  body: string;
  is_public: number;
  created_at: string;
}

interface ServiceListingRow {
  id: string;
  slug: string;
  title: string;
  category: string;
  starting_price_cents: number;
  currency: string;
  delivery_days: number;
}

export interface PortfolioSettingsDTO {
  headline: string;
  introduction: string;
  specialties: string[];
  featuredProjectSlugs: string[];
  pinnedContributionIds: string[];
  sectionOrder: string[];
  hiddenSections: string[];
  contactPreferences: 'on_platform_only' | 'email_visible' | 'paused';
  isPublic: boolean;
  updatedAt?: string;
}

export function isMissingTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /no such table:\s*(?:portfolio_|service_listings)/i.test(message);
}

function pendingMigration(request: Request, env: Env): Response {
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

function parseJsonStringArray(raw: string | null | undefined, fallback: string[] = []): string[] {
  if (!raw) return [...fallback];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...fallback];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [...fallback];
  }
}

export function sanitizeStringList(
  value: unknown,
  maxItems: number,
  maxItemLength: number,
): { ok: true; items: string[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) {
    return { ok: false, error: 'Expected a list of text values.' };
  }
  if (value.length > maxItems) {
    return { ok: false, error: `Too many items (maximum ${maxItems}).` };
  }
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      return { ok: false, error: 'List items must be text values.' };
    }
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxItemLength) {
      return { ok: false, error: `Each item must be ${maxItemLength} characters or fewer.` };
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      items.push(trimmed);
    }
  }
  return { ok: true, items };
}

export function sanitizeHttpUrlList(
  value: unknown,
  maxItems = 10,
): { ok: true; urls: string[] } | { ok: false; error: string } {
  const list = sanitizeStringList(value, maxItems, 2000);
  if (!list.ok) return list;
  for (const url of list.items) {
    if (!isSafeHttpUrl(url)) {
      return { ok: false, error: 'Evidence and media URLs must start with https:// or http://.' };
    }
  }
  return { ok: true, urls: list.items };
}

export function sanitizeSectionList(
  value: unknown,
): { ok: true; sections: string[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) {
    return { ok: false, error: 'Sections must be a list.' };
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !ALLOWED_SECTIONS.has(entry)) {
      return { ok: false, error: 'Unknown portfolio section identifier.' };
    }
    if (!seen.has(entry)) {
      seen.add(entry);
      out.push(entry);
    }
  }
  return { ok: true, sections: out };
}

function cleanText(value: unknown, maxLen: number): { ok: true; value: string } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false, error: 'Expected text value.' };
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    return { ok: false, error: `Text must be ${maxLen} characters or fewer.` };
  }
  return { ok: true, value: trimmed };
}

function defaultPortfolioSettings(): PortfolioSettingsDTO {
  return {
    headline: '',
    introduction: '',
    specialties: [],
    featuredProjectSlugs: [],
    pinnedContributionIds: [],
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    hiddenSections: [],
    contactPreferences: 'on_platform_only',
    isPublic: true,
  };
}

function mapPortfolioProfile(row: PortfolioProfileRow | null): PortfolioSettingsDTO {
  if (!row) return defaultPortfolioSettings();
  const sectionOrder = parseJsonStringArray(row.section_order_json, [...DEFAULT_SECTION_ORDER]).filter((s) =>
    ALLOWED_SECTIONS.has(s),
  );
  const hiddenSections = parseJsonStringArray(row.hidden_sections_json).filter((s) => ALLOWED_SECTIONS.has(s));
  const contactPreferences = ALLOWED_CONTACT_PREFS.has(row.contact_preferences)
    ? row.contact_preferences
    : 'on_platform_only';
  return {
    headline: row.headline,
    introduction: row.introduction,
    specialties: parseJsonStringArray(row.specialties_json),
    featuredProjectSlugs: parseJsonStringArray(row.featured_project_slugs_json),
    pinnedContributionIds: parseJsonStringArray(row.pinned_contribution_ids_json),
    sectionOrder: sectionOrder.length > 0 ? sectionOrder : [...DEFAULT_SECTION_ORDER],
    hiddenSections,
    contactPreferences,
    isPublic: row.is_public === 1,
    updatedAt: row.updated_at,
  };
}

function mapCaseStudy(row: CaseStudyRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    projectSlug: row.project_slug,
    projectContext: row.project_context,
    problemStatement: row.problem_statement,
    contributionSummary: row.contribution_summary,
    individualResponsibilities: row.individual_responsibilities,
    technologies: parseJsonStringArray(row.technologies_json),
    technicalApproach: row.technical_approach,
    measurableOutcomes: row.measurable_outcomes,
    collaborators: parseJsonStringArray(row.collaborators_json),
    evidenceUrls: parseJsonStringArray(row.evidence_urls_json).filter((u) => isSafeHttpUrl(u)),
    mediaUrls: parseJsonStringArray(row.media_urls_json).filter((u) => isSafeHttpUrl(u)),
    verificationStatus: row.verification_status,
    isPublic: row.is_public === 1,
    isFeatured: row.is_featured === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExperience(row: ExperienceRow) {
  return {
    id: row.id,
    roleTitle: row.role_title,
    organizationName: row.organization_name,
    employmentType: row.employment_type,
    startDate: row.start_date,
    endDate: row.end_date,
    summary: row.summary,
    isPublic: row.is_public === 1,
    createdAt: row.created_at,
  };
}

function mapEducation(row: EducationRow) {
  return {
    id: row.id,
    institution: row.institution,
    program: row.program,
    graduationYear: row.graduation_year,
    notes: row.notes,
    isPublic: row.is_public === 1,
    createdAt: row.created_at,
  };
}

function mapAward(row: AwardRow) {
  return {
    id: row.id,
    title: row.title,
    issuer: row.issuer,
    issuedDate: row.issued_date,
    evidenceUrl: row.evidence_url && isSafeHttpUrl(row.evidence_url) ? row.evidence_url : null,
    kind: row.kind === 'certification' ? 'certification' : 'award',
    isPublic: row.is_public === 1,
    createdAt: row.created_at,
  };
}

function mapRecommendation(row: RecommendationRow) {
  return {
    id: row.id,
    authorUsername: row.author_username,
    authorDisplayName: row.author_display_name,
    relationship: row.relationship,
    body: row.body,
    isPublic: row.is_public === 1,
    createdAt: row.created_at,
  };
}

function safeDecodeSegment(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function generateUniqueCaseStudySlug(
  db: D1Database,
  userId: string,
  title: string,
  excludeId?: string,
): Promise<string> {
  const base = (slugifyProjectName(title) || 'case-study').slice(0, 72);
  let candidate = base;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const existing = excludeId
      ? await db
          .prepare('SELECT id FROM portfolio_case_studies WHERE user_id = ? AND slug = ? AND id != ? LIMIT 1')
          .bind(userId, candidate, excludeId)
          .first<{ id: string }>()
      : await db
          .prepare('SELECT id FROM portfolio_case_studies WHERE user_id = ? AND slug = ? LIMIT 1')
          .bind(userId, candidate)
          .first<{ id: string }>();
    if (!existing) return candidate;
    candidate = `${base}-${attempt + 2}`;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

async function resolveLinkedProjectVerification(
  db: D1Database,
  userId: string,
  projectSlug: string | null,
): Promise<
  | { ok: true; projectSlug: string | null; verificationStatus: 'publicly_linked' | 'self_reported' }
  | { ok: false; status: number; error: string }
> {
  if (!projectSlug) {
    return { ok: true, projectSlug: null, verificationStatus: 'self_reported' };
  }
  const project = await db
    .prepare(
      `SELECT p.id, p.slug, p.owner_id, p.visibility, p.is_draft, p.archived_at,
              pm.id AS member_id
       FROM projects p
       LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.membership_status = 'active'
       WHERE p.slug = ? AND p.archived_at IS NULL
       LIMIT 1`,
    )
    .bind(userId, projectSlug)
    .first<{
      id: string;
      slug: string;
      owner_id: string;
      visibility: string;
      is_draft: number;
      archived_at: string | null;
      member_id: string | null;
    }>();

  if (!project) {
    return { ok: false, status: 400, error: 'Linked project was not found.' };
  }
  const isParticipant = project.owner_id === userId || Boolean(project.member_id);
  if ((project.visibility !== 'public' || project.is_draft === 1) && !isParticipant) {
    return { ok: false, status: 403, error: 'You do not have access to link that project.' };
  }
  return {
    ok: true,
    projectSlug: project.slug,
    verificationStatus: isParticipant ? 'publicly_linked' : 'self_reported',
  };
}

async function loadPortfolioItems(db: D1Database, userId: string, includePrivate: boolean) {
  const visClause = includePrivate ? '' : ' AND is_public = 1';

  const [caseStudiesRes, experienceRes, educationRes, awardsRes, recommendationsRes] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM portfolio_case_studies
         WHERE user_id = ?${visClause}
         ORDER BY is_featured DESC, created_at DESC`,
      )
      .bind(userId)
      .all<CaseStudyRow>(),
    db
      .prepare(
        `SELECT * FROM portfolio_experience
         WHERE user_id = ?${visClause}
         ORDER BY start_date DESC, created_at DESC`,
      )
      .bind(userId)
      .all<ExperienceRow>(),
    db
      .prepare(
        `SELECT * FROM portfolio_education
         WHERE user_id = ?${visClause}
         ORDER BY COALESCE(graduation_year, '') DESC, created_at DESC`,
      )
      .bind(userId)
      .all<EducationRow>(),
    db
      .prepare(
        `SELECT * FROM portfolio_awards
         WHERE user_id = ?${visClause}
         ORDER BY COALESCE(issued_date, '') DESC, created_at DESC`,
      )
      .bind(userId)
      .all<AwardRow>(),
    db
      .prepare(
        `SELECT r.id, r.recipient_user_id, r.author_user_id, r.relationship, r.body, r.is_public, r.created_at,
                u.username AS author_username, u.display_name AS author_display_name
         FROM portfolio_recommendations r
         JOIN users u ON u.id = r.author_user_id AND u.deactivated_at IS NULL
         WHERE r.recipient_user_id = ?${includePrivate ? '' : ' AND r.is_public = 1'}
         ORDER BY r.created_at DESC`,
      )
      .bind(userId)
      .all<RecommendationRow>(),
  ]);

  let services: ServiceListingRow[] = [];
  try {
    const servicesRes = await db
      .prepare(
        `SELECT id, slug, title, category, starting_price_cents, currency, delivery_days
         FROM service_listings
         WHERE seller_user_id = ? AND status = 'published'
         ORDER BY is_featured DESC, created_at DESC`,
      )
      .bind(userId)
      .all<ServiceListingRow>();
    services = servicesRes.results;
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    services = [];
  }

  return {
    caseStudies: caseStudiesRes.results.map(mapCaseStudy),
    experience: experienceRes.results.map(mapExperience),
    education: educationRes.results.map(mapEducation),
    awards: awardsRes.results.map(mapAward),
    recommendations: recommendationsRes.results.map(mapRecommendation),
    services: services.map((s) => ({
      id: s.id,
      slug: s.slug,
      title: s.title,
      category: s.category,
      startingPriceCents: s.starting_price_cents,
      currency: s.currency,
      deliveryDays: s.delivery_days,
    })),
  };
}

export async function handlePortfolioWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser?: GetOptionalUserFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/portfolio/')) {
    return null;
  }

  try {
    // -----------------------------------------------------------------------
    // 1. Authenticated owner portfolio settings & collections (/api/portfolio/me)
    // -----------------------------------------------------------------------
    if (pathname === '/api/portfolio/me') {
      if (method === 'GET') {
        const auth = await requireAuth();
        if (!auth.user) return auth.response;

        const profileRow = await env.DB
          .prepare('SELECT * FROM portfolio_profiles WHERE user_id = ? LIMIT 1')
          .bind(auth.user.id)
          .first<PortfolioProfileRow>();
        const items = await loadPortfolioItems(env.DB, auth.user.id, true);

        return jsonResponse(
          {
            portfolio: mapPortfolioProfile(profileRow),
            ...items,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      if (method === 'PUT' || method === 'PATCH') {
        const auth = await requireAuth();
        if (!auth.user) return auth.response;

        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }

        const existingRow = await env.DB
          .prepare('SELECT * FROM portfolio_profiles WHERE user_id = ? LIMIT 1')
          .bind(auth.user.id)
          .first<PortfolioProfileRow>();
        const current = mapPortfolioProfile(existingRow);
        const body = parsed.data;

        let headline = current.headline;
        if ('headline' in body) {
          const res = cleanText(body.headline, 140);
          if (!res.ok) return jsonResponse({ error: `Headline: ${res.error}` }, 400, request, env, { noStore: true });
          headline = res.value;
        }

        let introduction = current.introduction;
        if ('introduction' in body) {
          const res = cleanText(body.introduction, 2000);
          if (!res.ok) return jsonResponse({ error: `Introduction: ${res.error}` }, 400, request, env, { noStore: true });
          introduction = res.value;
        }

        let specialties = current.specialties;
        if ('specialties' in body) {
          const res = sanitizeStringList(body.specialties, 20, 60);
          if (!res.ok) return jsonResponse({ error: `Specialties: ${res.error}` }, 400, request, env, { noStore: true });
          specialties = res.items;
        }

        let featuredProjectSlugs = current.featuredProjectSlugs;
        if ('featuredProjectSlugs' in body) {
          const res = sanitizeStringList(body.featuredProjectSlugs, 20, 120);
          if (!res.ok) return jsonResponse({ error: `Featured projects: ${res.error}` }, 400, request, env, { noStore: true });
          featuredProjectSlugs = res.items;
        }

        let pinnedContributionIds = current.pinnedContributionIds;
        if ('pinnedContributionIds' in body) {
          const res = sanitizeStringList(body.pinnedContributionIds, 20, 120);
          if (!res.ok) return jsonResponse({ error: `Pinned contributions: ${res.error}` }, 400, request, env, { noStore: true });
          pinnedContributionIds = res.items;
        }

        let sectionOrder = current.sectionOrder;
        if ('sectionOrder' in body) {
          const res = sanitizeSectionList(body.sectionOrder);
          if (!res.ok) return jsonResponse({ error: res.error }, 400, request, env, { noStore: true });
          sectionOrder = res.sections.length > 0 ? res.sections : [...DEFAULT_SECTION_ORDER];
        }

        let hiddenSections = current.hiddenSections;
        if ('hiddenSections' in body) {
          const res = sanitizeSectionList(body.hiddenSections);
          if (!res.ok) return jsonResponse({ error: res.error }, 400, request, env, { noStore: true });
          hiddenSections = res.sections;
        }

        let contactPreferences = current.contactPreferences;
        if ('contactPreferences' in body) {
          if (typeof body.contactPreferences !== 'string' || !ALLOWED_CONTACT_PREFS.has(body.contactPreferences)) {
            return jsonResponse({ error: 'Invalid contact preference.' }, 400, request, env, { noStore: true });
          }
          contactPreferences = body.contactPreferences as PortfolioSettingsDTO['contactPreferences'];
        }

        let isPublic = current.isPublic;
        if ('isPublic' in body) {
          if (typeof body.isPublic !== 'boolean') {
            return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
          }
          isPublic = body.isPublic;
        }

        const now = new Date().toISOString();
        await env.DB
          .prepare(
            `INSERT INTO portfolio_profiles (
               user_id, headline, introduction, specialties_json,
               featured_project_slugs_json, pinned_contribution_ids_json,
               section_order_json, hidden_sections_json,
               contact_preferences, is_public, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               headline = excluded.headline,
               introduction = excluded.introduction,
               specialties_json = excluded.specialties_json,
               featured_project_slugs_json = excluded.featured_project_slugs_json,
               pinned_contribution_ids_json = excluded.pinned_contribution_ids_json,
               section_order_json = excluded.section_order_json,
               hidden_sections_json = excluded.hidden_sections_json,
               contact_preferences = excluded.contact_preferences,
               is_public = excluded.is_public,
               updated_at = excluded.updated_at`,
          )
          .bind(
            auth.user.id,
            headline,
            introduction,
            JSON.stringify(specialties),
            JSON.stringify(featuredProjectSlugs),
            JSON.stringify(pinnedContributionIds),
            JSON.stringify(sectionOrder),
            JSON.stringify(hiddenSections),
            contactPreferences,
            isPublic ? 1 : 0,
            now,
          )
          .run();

        return jsonResponse(
          {
            portfolio: {
              headline,
              introduction,
              specialties,
              featuredProjectSlugs,
              pinnedContributionIds,
              sectionOrder,
              hiddenSections,
              contactPreferences,
              isPublic,
              updatedAt: now,
            },
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    // -----------------------------------------------------------------------
    // 2. Case Studies CRUD (/api/portfolio/case-studies[/:id])
    // -----------------------------------------------------------------------
    if (pathname === '/api/portfolio/case-studies') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;

      if (method === 'GET') {
        const res = await env.DB
          .prepare('SELECT * FROM portfolio_case_studies WHERE user_id = ? ORDER BY is_featured DESC, created_at DESC')
          .bind(auth.user.id)
          .all<CaseStudyRow>();
        return jsonResponse({ caseStudies: res.results.map(mapCaseStudy) }, 200, request, env, { noStore: true });
      }

      if (method === 'POST') {
        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const titleRes = cleanText(body.title, 160);
        if (!titleRes.ok || !titleRes.value) {
          return jsonResponse({ error: 'Case study title is required (up to 160 characters).' }, 400, request, env, { noStore: true });
        }
        const rawSlugRes = cleanText(body.projectSlug, 120);
        if (!rawSlugRes.ok) return jsonResponse({ error: `Project slug: ${rawSlugRes.error}` }, 400, request, env, { noStore: true });
        const linkCheck = await resolveLinkedProjectVerification(env.DB, auth.user.id, rawSlugRes.value || null);
        if (!linkCheck.ok) {
          return jsonResponse({ error: linkCheck.error }, linkCheck.status, request, env, { noStore: true });
        }

        const contextRes = cleanText(body.projectContext, 1000);
        const problemRes = cleanText(body.problemStatement, 3000);
        const contribRes = cleanText(body.contributionSummary, 2000);
        const respRes = cleanText(body.individualResponsibilities, 2000);
        const approachRes = cleanText(body.technicalApproach, 4000);
        const outcomesRes = cleanText(body.measurableOutcomes, 3000);
        if (!contextRes.ok || !problemRes.ok || !contribRes.ok || !respRes.ok || !approachRes.ok || !outcomesRes.ok) {
          return jsonResponse({ error: 'One or more text fields exceed the allowed length.' }, 400, request, env, { noStore: true });
        }

        const techRes = body.technologies === undefined ? { ok: true as const, items: [] as string[] } : sanitizeStringList(body.technologies, 25, 60);
        if (!techRes.ok) return jsonResponse({ error: `Technologies: ${techRes.error}` }, 400, request, env, { noStore: true });
        const collabRes = body.collaborators === undefined ? { ok: true as const, items: [] as string[] } : sanitizeStringList(body.collaborators, 25, 80);
        if (!collabRes.ok) return jsonResponse({ error: `Collaborators: ${collabRes.error}` }, 400, request, env, { noStore: true });
        const evidenceRes = body.evidenceUrls === undefined ? { ok: true as const, urls: [] as string[] } : sanitizeHttpUrlList(body.evidenceUrls, 10);
        if (!evidenceRes.ok) return jsonResponse({ error: evidenceRes.error }, 400, request, env, { noStore: true });
        const mediaRes = body.mediaUrls === undefined ? { ok: true as const, urls: [] as string[] } : sanitizeHttpUrlList(body.mediaUrls, 10);
        if (!mediaRes.ok) return jsonResponse({ error: mediaRes.error }, 400, request, env, { noStore: true });

        if (body.isPublic !== undefined && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }
        if (body.isFeatured !== undefined && typeof body.isFeatured !== 'boolean') {
          return jsonResponse({ error: 'isFeatured must be a boolean.' }, 400, request, env, { noStore: true });
        }

        const id = `cs_${crypto.randomUUID()}`;
        const slug = await generateUniqueCaseStudySlug(env.DB, auth.user.id, titleRes.value);
        const now = new Date().toISOString();

        await env.DB
          .prepare(
            `INSERT INTO portfolio_case_studies (
               id, user_id, slug, title, project_slug, project_context,
               problem_statement, contribution_summary, individual_responsibilities,
               technologies_json, technical_approach, measurable_outcomes,
               collaborators_json, evidence_urls_json, media_urls_json,
               verification_status, is_public, is_featured, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            auth.user.id,
            slug,
            titleRes.value,
            linkCheck.projectSlug,
            contextRes.value,
            problemRes.value,
            contribRes.value,
            respRes.value,
            JSON.stringify(techRes.items),
            approachRes.value,
            outcomesRes.value,
            JSON.stringify(collabRes.items),
            JSON.stringify(evidenceRes.urls),
            JSON.stringify(mediaRes.urls),
            linkCheck.verificationStatus,
            body.isPublic === false ? 0 : 1,
            body.isFeatured === true ? 1 : 0,
            now,
            now,
          )
          .run();

        const created = await env.DB
          .prepare('SELECT * FROM portfolio_case_studies WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(id, auth.user.id)
          .first<CaseStudyRow>();
        return jsonResponse({ caseStudy: created ? mapCaseStudy(created) : null }, 201, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    const caseStudyMatch = pathname.match(/^\/api\/portfolio\/case-studies\/([^/]+)$/);
    if (caseStudyMatch) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const itemId = safeDecodeSegment(caseStudyMatch[1]);
      if (!itemId) return jsonResponse({ error: 'Invalid case study identifier.' }, 400, request, env, { noStore: true });

      if (method === 'DELETE') {
        const result = await env.DB
          .prepare('DELETE FROM portfolio_case_studies WHERE id = ? AND user_id = ?')
          .bind(itemId, auth.user.id)
          .run();
        if (!result.meta.changes) {
          return jsonResponse({ error: 'Case study not found.' }, 404, request, env, { noStore: true });
        }
        return jsonResponse({ ok: true, id: itemId }, 200, request, env, { noStore: true });
      }

      if (method === 'PUT' || method === 'PATCH') {
        const existing = await env.DB
          .prepare('SELECT * FROM portfolio_case_studies WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<CaseStudyRow>();
        if (!existing) {
          return jsonResponse({ error: 'Case study not found.' }, 404, request, env, { noStore: true });
        }

        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        let title = existing.title;
        let slug = existing.slug;
        if ('title' in body) {
          const res = cleanText(body.title, 160);
          if (!res.ok || !res.value) {
            return jsonResponse({ error: 'Case study title is required (up to 160 characters).' }, 400, request, env, { noStore: true });
          }
          title = res.value;
          if (title !== existing.title) {
            slug = await generateUniqueCaseStudySlug(env.DB, auth.user.id, title, itemId);
          }
        }

        let projectSlug = existing.project_slug;
        let verificationStatus = existing.verification_status;
        if ('projectSlug' in body) {
          const rawSlugRes = cleanText(body.projectSlug, 120);
          if (!rawSlugRes.ok) return jsonResponse({ error: `Project slug: ${rawSlugRes.error}` }, 400, request, env, { noStore: true });
          const linkCheck = await resolveLinkedProjectVerification(env.DB, auth.user.id, rawSlugRes.value || null);
          if (!linkCheck.ok) {
            return jsonResponse({ error: linkCheck.error }, linkCheck.status, request, env, { noStore: true });
          }
          projectSlug = linkCheck.projectSlug;
          verificationStatus = linkCheck.verificationStatus;
        }

        const applyText = (key: string, current: string, maxLen: number) => {
          if (!(key in body)) return { ok: true as const, value: current };
          return cleanText(body[key], maxLen);
        };
        const projectContext = applyText('projectContext', existing.project_context, 1000);
        const problemStatement = applyText('problemStatement', existing.problem_statement, 3000);
        const contributionSummary = applyText('contributionSummary', existing.contribution_summary, 2000);
        const individualResponsibilities = applyText('individualResponsibilities', existing.individual_responsibilities, 2000);
        const technicalApproach = applyText('technicalApproach', existing.technical_approach, 4000);
        const measurableOutcomes = applyText('measurableOutcomes', existing.measurable_outcomes, 3000);
        if (!projectContext.ok || !problemStatement.ok || !contributionSummary.ok || !individualResponsibilities.ok || !technicalApproach.ok || !measurableOutcomes.ok) {
          return jsonResponse({ error: 'One or more text fields exceed the allowed length.' }, 400, request, env, { noStore: true });
        }

        const techJson = 'technologies' in body ? sanitizeStringList(body.technologies, 25, 60) : null;
        if (techJson && !techJson.ok) return jsonResponse({ error: `Technologies: ${techJson.error}` }, 400, request, env, { noStore: true });
        const collabJson = 'collaborators' in body ? sanitizeStringList(body.collaborators, 25, 80) : null;
        if (collabJson && !collabJson.ok) return jsonResponse({ error: `Collaborators: ${collabJson.error}` }, 400, request, env, { noStore: true });
        const evidenceJson = 'evidenceUrls' in body ? sanitizeHttpUrlList(body.evidenceUrls, 10) : null;
        if (evidenceJson && !evidenceJson.ok) return jsonResponse({ error: evidenceJson.error }, 400, request, env, { noStore: true });
        const mediaJson = 'mediaUrls' in body ? sanitizeHttpUrlList(body.mediaUrls, 10) : null;
        if (mediaJson && !mediaJson.ok) return jsonResponse({ error: mediaJson.error }, 400, request, env, { noStore: true });

        if ('isPublic' in body && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }
        if ('isFeatured' in body && typeof body.isFeatured !== 'boolean') {
          return jsonResponse({ error: 'isFeatured must be a boolean.' }, 400, request, env, { noStore: true });
        }

        const now = new Date().toISOString();
        await env.DB
          .prepare(
            `UPDATE portfolio_case_studies
             SET slug = ?, title = ?, project_slug = ?, project_context = ?,
                 problem_statement = ?, contribution_summary = ?, individual_responsibilities = ?,
                 technologies_json = ?, technical_approach = ?, measurable_outcomes = ?,
                 collaborators_json = ?, evidence_urls_json = ?, media_urls_json = ?,
                 verification_status = ?, is_public = ?, is_featured = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(
            slug,
            title,
            projectSlug,
            projectContext.value,
            problemStatement.value,
            contributionSummary.value,
            individualResponsibilities.value,
            techJson ? JSON.stringify(techJson.items) : existing.technologies_json,
            technicalApproach.value,
            measurableOutcomes.value,
            collabJson ? JSON.stringify(collabJson.items) : existing.collaborators_json,
            evidenceJson ? JSON.stringify(evidenceJson.urls) : existing.evidence_urls_json,
            mediaJson ? JSON.stringify(mediaJson.urls) : existing.media_urls_json,
            verificationStatus,
            'isPublic' in body ? (body.isPublic ? 1 : 0) : existing.is_public,
            'isFeatured' in body ? (body.isFeatured ? 1 : 0) : existing.is_featured,
            now,
            itemId,
            auth.user.id,
          )
          .run();

        const updated = await env.DB
          .prepare('SELECT * FROM portfolio_case_studies WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<CaseStudyRow>();
        return jsonResponse({ caseStudy: updated ? mapCaseStudy(updated) : null }, 200, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    // -----------------------------------------------------------------------
    // 3. Experience CRUD (/api/portfolio/experience[/:id])
    // -----------------------------------------------------------------------
    if (pathname === '/api/portfolio/experience') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;

      if (method === 'GET') {
        const res = await env.DB
          .prepare('SELECT * FROM portfolio_experience WHERE user_id = ? ORDER BY start_date DESC, created_at DESC')
          .bind(auth.user.id)
          .all<ExperienceRow>();
        return jsonResponse({ experience: res.results.map(mapExperience) }, 200, request, env, { noStore: true });
      }

      if (method === 'POST') {
        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const roleRes = cleanText(body.roleTitle, 120);
        const orgRes = cleanText(body.organizationName, 140);
        const startRes = cleanText(body.startDate, 20);
        const endRes = cleanText(body.endDate, 20);
        const summaryRes = cleanText(body.summary, 2000);
        if (!roleRes.ok || !roleRes.value) {
          return jsonResponse({ error: 'Role title is required (up to 120 characters).' }, 400, request, env, { noStore: true });
        }
        if (!orgRes.ok || !orgRes.value) {
          return jsonResponse({ error: 'Organization name is required (up to 140 characters).' }, 400, request, env, { noStore: true });
        }
        if (!startRes.ok || !startRes.value) {
          return jsonResponse({ error: 'Start date is required (up to 20 characters).' }, 400, request, env, { noStore: true });
        }
        if (!endRes.ok) return jsonResponse({ error: `End date: ${endRes.error}` }, 400, request, env, { noStore: true });
        if (!summaryRes.ok) return jsonResponse({ error: `Summary: ${summaryRes.error}` }, 400, request, env, { noStore: true });

        const rawType = typeof body.employmentType === 'string' && body.employmentType.trim()
          ? body.employmentType.trim().toLowerCase()
          : 'full_time';
        if (!ALLOWED_EMPLOYMENT_TYPES.has(rawType)) {
          return jsonResponse({ error: 'Invalid employment type.' }, 400, request, env, { noStore: true });
        }
        if (body.isPublic !== undefined && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }

        const id = `exp_${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB
          .prepare(
            `INSERT INTO portfolio_experience (
               id, user_id, role_title, organization_name, employment_type,
               start_date, end_date, summary, is_public, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            auth.user.id,
            roleRes.value,
            orgRes.value,
            rawType,
            startRes.value,
            endRes.value || null,
            summaryRes.value,
            body.isPublic === false ? 0 : 1,
            now,
          )
          .run();

        const created = await env.DB
          .prepare('SELECT * FROM portfolio_experience WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(id, auth.user.id)
          .first<ExperienceRow>();
        return jsonResponse({ experience: created ? mapExperience(created) : null }, 201, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    const expMatch = pathname.match(/^\/api\/portfolio\/experience\/([^/]+)$/);
    if (expMatch) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const itemId = safeDecodeSegment(expMatch[1]);
      if (!itemId) return jsonResponse({ error: 'Invalid experience identifier.' }, 400, request, env, { noStore: true });

      if (method === 'DELETE') {
        const result = await env.DB
          .prepare('DELETE FROM portfolio_experience WHERE id = ? AND user_id = ?')
          .bind(itemId, auth.user.id)
          .run();
        if (!result.meta.changes) {
          return jsonResponse({ error: 'Experience entry not found.' }, 404, request, env, { noStore: true });
        }
        return jsonResponse({ ok: true, id: itemId }, 200, request, env, { noStore: true });
      }

      if (method === 'PUT' || method === 'PATCH') {
        const existing = await env.DB
          .prepare('SELECT * FROM portfolio_experience WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<ExperienceRow>();
        if (!existing) {
          return jsonResponse({ error: 'Experience entry not found.' }, 404, request, env, { noStore: true });
        }

        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const roleRes = 'roleTitle' in body ? cleanText(body.roleTitle, 120) : { ok: true as const, value: existing.role_title };
        const orgRes = 'organizationName' in body ? cleanText(body.organizationName, 140) : { ok: true as const, value: existing.organization_name };
        const startRes = 'startDate' in body ? cleanText(body.startDate, 20) : { ok: true as const, value: existing.start_date };
        const endRes = 'endDate' in body ? cleanText(body.endDate, 20) : { ok: true as const, value: existing.end_date ?? '' };
        const summaryRes = 'summary' in body ? cleanText(body.summary, 2000) : { ok: true as const, value: existing.summary };
        if (!roleRes.ok || !roleRes.value || !orgRes.ok || !orgRes.value || !startRes.ok || !startRes.value || !endRes.ok || !summaryRes.ok) {
          return jsonResponse({ error: 'Invalid experience entry fields.' }, 400, request, env, { noStore: true });
        }

        let employmentType = existing.employment_type;
        if ('employmentType' in body) {
          if (typeof body.employmentType !== 'string' || !ALLOWED_EMPLOYMENT_TYPES.has(body.employmentType.trim().toLowerCase())) {
            return jsonResponse({ error: 'Invalid employment type.' }, 400, request, env, { noStore: true });
          }
          employmentType = body.employmentType.trim().toLowerCase();
        }
        if ('isPublic' in body && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }

        await env.DB
          .prepare(
            `UPDATE portfolio_experience
             SET role_title = ?, organization_name = ?, employment_type = ?,
                 start_date = ?, end_date = ?, summary = ?, is_public = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(
            roleRes.value,
            orgRes.value,
            employmentType,
            startRes.value,
            endRes.value || null,
            summaryRes.value,
            'isPublic' in body ? (body.isPublic ? 1 : 0) : existing.is_public,
            itemId,
            auth.user.id,
          )
          .run();

        const updated = await env.DB
          .prepare('SELECT * FROM portfolio_experience WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<ExperienceRow>();
        return jsonResponse({ experience: updated ? mapExperience(updated) : null }, 200, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    // -----------------------------------------------------------------------
    // 4. Education CRUD (/api/portfolio/education[/:id])
    // -----------------------------------------------------------------------
    if (pathname === '/api/portfolio/education') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;

      if (method === 'GET') {
        const res = await env.DB
          .prepare("SELECT * FROM portfolio_education WHERE user_id = ? ORDER BY COALESCE(graduation_year, '') DESC, created_at DESC")
          .bind(auth.user.id)
          .all<EducationRow>();
        return jsonResponse({ education: res.results.map(mapEducation) }, 200, request, env, { noStore: true });
      }

      if (method === 'POST') {
        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const instRes = cleanText(body.institution, 160);
        const progRes = cleanText(body.program, 160);
        const yearRes = cleanText(body.graduationYear, 20);
        const notesRes = cleanText(body.notes, 1000);
        if (!instRes.ok || !instRes.value) {
          return jsonResponse({ error: 'Institution is required (up to 160 characters).' }, 400, request, env, { noStore: true });
        }
        if (!progRes.ok || !progRes.value) {
          return jsonResponse({ error: 'Program or degree is required (up to 160 characters).' }, 400, request, env, { noStore: true });
        }
        if (!yearRes.ok) return jsonResponse({ error: `Graduation year: ${yearRes.error}` }, 400, request, env, { noStore: true });
        if (!notesRes.ok) return jsonResponse({ error: `Notes: ${notesRes.error}` }, 400, request, env, { noStore: true });
        if (body.isPublic !== undefined && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }

        const id = `edu_${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB
          .prepare(
            `INSERT INTO portfolio_education (
               id, user_id, institution, program, graduation_year, notes, is_public, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            auth.user.id,
            instRes.value,
            progRes.value,
            yearRes.value || null,
            notesRes.value,
            body.isPublic === false ? 0 : 1,
            now,
          )
          .run();

        const created = await env.DB
          .prepare('SELECT * FROM portfolio_education WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(id, auth.user.id)
          .first<EducationRow>();
        return jsonResponse({ education: created ? mapEducation(created) : null }, 201, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    const eduMatch = pathname.match(/^\/api\/portfolio\/education\/([^/]+)$/);
    if (eduMatch) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const itemId = safeDecodeSegment(eduMatch[1]);
      if (!itemId) return jsonResponse({ error: 'Invalid education identifier.' }, 400, request, env, { noStore: true });

      if (method === 'DELETE') {
        const result = await env.DB
          .prepare('DELETE FROM portfolio_education WHERE id = ? AND user_id = ?')
          .bind(itemId, auth.user.id)
          .run();
        if (!result.meta.changes) {
          return jsonResponse({ error: 'Education entry not found.' }, 404, request, env, { noStore: true });
        }
        return jsonResponse({ ok: true, id: itemId }, 200, request, env, { noStore: true });
      }

      if (method === 'PUT' || method === 'PATCH') {
        const existing = await env.DB
          .prepare('SELECT * FROM portfolio_education WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<EducationRow>();
        if (!existing) {
          return jsonResponse({ error: 'Education entry not found.' }, 404, request, env, { noStore: true });
        }

        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const instRes = 'institution' in body ? cleanText(body.institution, 160) : { ok: true as const, value: existing.institution };
        const progRes = 'program' in body ? cleanText(body.program, 160) : { ok: true as const, value: existing.program };
        const yearRes = 'graduationYear' in body ? cleanText(body.graduationYear, 20) : { ok: true as const, value: existing.graduation_year ?? '' };
        const notesRes = 'notes' in body ? cleanText(body.notes, 1000) : { ok: true as const, value: existing.notes };
        if (!instRes.ok || !instRes.value || !progRes.ok || !progRes.value || !yearRes.ok || !notesRes.ok) {
          return jsonResponse({ error: 'Invalid education entry fields.' }, 400, request, env, { noStore: true });
        }
        if ('isPublic' in body && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }

        await env.DB
          .prepare(
            `UPDATE portfolio_education
             SET institution = ?, program = ?, graduation_year = ?, notes = ?, is_public = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(
            instRes.value,
            progRes.value,
            yearRes.value || null,
            notesRes.value,
            'isPublic' in body ? (body.isPublic ? 1 : 0) : existing.is_public,
            itemId,
            auth.user.id,
          )
          .run();

        const updated = await env.DB
          .prepare('SELECT * FROM portfolio_education WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<EducationRow>();
        return jsonResponse({ education: updated ? mapEducation(updated) : null }, 200, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    // -----------------------------------------------------------------------
    // 5. Awards & Certifications CRUD (/api/portfolio/awards[/:id])
    // -----------------------------------------------------------------------
    if (pathname === '/api/portfolio/awards') {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;

      if (method === 'GET') {
        const res = await env.DB
          .prepare("SELECT * FROM portfolio_awards WHERE user_id = ? ORDER BY COALESCE(issued_date, '') DESC, created_at DESC")
          .bind(auth.user.id)
          .all<AwardRow>();
        return jsonResponse({ awards: res.results.map(mapAward) }, 200, request, env, { noStore: true });
      }

      if (method === 'POST') {
        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const titleRes = cleanText(body.title, 160);
        const issuerRes = cleanText(body.issuer, 160);
        const dateRes = cleanText(body.issuedDate, 20);
        const urlRes = cleanText(body.evidenceUrl, 2000);
        if (!titleRes.ok || !titleRes.value) {
          return jsonResponse({ error: 'Title is required (up to 160 characters).' }, 400, request, env, { noStore: true });
        }
        if (!issuerRes.ok || !issuerRes.value) {
          return jsonResponse({ error: 'Issuer is required (up to 160 characters).' }, 400, request, env, { noStore: true });
        }
        if (!dateRes.ok) return jsonResponse({ error: `Issued date: ${dateRes.error}` }, 400, request, env, { noStore: true });
        if (!urlRes.ok) return jsonResponse({ error: `Evidence URL: ${urlRes.error}` }, 400, request, env, { noStore: true });
        if (urlRes.value && !isSafeHttpUrl(urlRes.value)) {
          return jsonResponse({ error: 'Evidence URL must start with https:// or http://.' }, 400, request, env, { noStore: true });
        }

        const kind = body.kind === undefined ? 'award' : body.kind;
        if (typeof kind !== 'string' || !ALLOWED_AWARD_KINDS.has(kind)) {
          return jsonResponse({ error: 'Credential kind must be "award" or "certification".' }, 400, request, env, { noStore: true });
        }
        if (body.isPublic !== undefined && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }

        const id = `awd_${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB
          .prepare(
            `INSERT INTO portfolio_awards (
               id, user_id, title, issuer, issued_date, evidence_url, kind, is_public, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            auth.user.id,
            titleRes.value,
            issuerRes.value,
            dateRes.value || null,
            urlRes.value || null,
            kind,
            body.isPublic === false ? 0 : 1,
            now,
          )
          .run();

        const created = await env.DB
          .prepare('SELECT * FROM portfolio_awards WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(id, auth.user.id)
          .first<AwardRow>();
        return jsonResponse({ award: created ? mapAward(created) : null }, 201, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    const awardMatch = pathname.match(/^\/api\/portfolio\/awards\/([^/]+)$/);
    if (awardMatch) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const itemId = safeDecodeSegment(awardMatch[1]);
      if (!itemId) return jsonResponse({ error: 'Invalid credential identifier.' }, 400, request, env, { noStore: true });

      if (method === 'DELETE') {
        const result = await env.DB
          .prepare('DELETE FROM portfolio_awards WHERE id = ? AND user_id = ?')
          .bind(itemId, auth.user.id)
          .run();
        if (!result.meta.changes) {
          return jsonResponse({ error: 'Credential not found.' }, 404, request, env, { noStore: true });
        }
        return jsonResponse({ ok: true, id: itemId }, 200, request, env, { noStore: true });
      }

      if (method === 'PUT' || method === 'PATCH') {
        const existing = await env.DB
          .prepare('SELECT * FROM portfolio_awards WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<AwardRow>();
        if (!existing) {
          return jsonResponse({ error: 'Credential not found.' }, 404, request, env, { noStore: true });
        }

        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const body = parsed.data;

        const titleRes = 'title' in body ? cleanText(body.title, 160) : { ok: true as const, value: existing.title };
        const issuerRes = 'issuer' in body ? cleanText(body.issuer, 160) : { ok: true as const, value: existing.issuer };
        const dateRes = 'issuedDate' in body ? cleanText(body.issuedDate, 20) : { ok: true as const, value: existing.issued_date ?? '' };
        const urlRes = 'evidenceUrl' in body ? cleanText(body.evidenceUrl, 2000) : { ok: true as const, value: existing.evidence_url ?? '' };
        if (!titleRes.ok || !titleRes.value || !issuerRes.ok || !issuerRes.value || !dateRes.ok || !urlRes.ok) {
          return jsonResponse({ error: 'Invalid credential fields.' }, 400, request, env, { noStore: true });
        }
        if (urlRes.value && !isSafeHttpUrl(urlRes.value)) {
          return jsonResponse({ error: 'Evidence URL must start with https:// or http://.' }, 400, request, env, { noStore: true });
        }
        let kind = existing.kind;
        if ('kind' in body) {
          if (typeof body.kind !== 'string' || !ALLOWED_AWARD_KINDS.has(body.kind)) {
            return jsonResponse({ error: 'Credential kind must be "award" or "certification".' }, 400, request, env, { noStore: true });
          }
          kind = body.kind as 'award' | 'certification';
        }
        if ('isPublic' in body && typeof body.isPublic !== 'boolean') {
          return jsonResponse({ error: 'isPublic must be a boolean.' }, 400, request, env, { noStore: true });
        }

        await env.DB
          .prepare(
            `UPDATE portfolio_awards
             SET title = ?, issuer = ?, issued_date = ?, evidence_url = ?, kind = ?, is_public = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(
            titleRes.value,
            issuerRes.value,
            dateRes.value || null,
            urlRes.value || null,
            kind,
            'isPublic' in body ? (body.isPublic ? 1 : 0) : existing.is_public,
            itemId,
            auth.user.id,
          )
          .run();

        const updated = await env.DB
          .prepare('SELECT * FROM portfolio_awards WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(itemId, auth.user.id)
          .first<AwardRow>();
        return jsonResponse({ award: updated ? mapAward(updated) : null }, 200, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    // -----------------------------------------------------------------------
    // 6. Recommendations (/api/portfolio/:username/recommendations[/:id])
    // -----------------------------------------------------------------------
    const recDeleteMatch = pathname.match(/^\/api\/portfolio\/([^/]+)\/recommendations\/([^/]+)$/);
    if (recDeleteMatch) {
      if (method !== 'DELETE') {
        return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
      }
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
      const username = safeDecodeSegment(recDeleteMatch[1]);
      const recId = safeDecodeSegment(recDeleteMatch[2]);
      if (!username || !recId) {
        return jsonResponse({ error: 'Invalid identifier.' }, 400, request, env, { noStore: true });
      }
      const targetUser = await env.DB
        .prepare('SELECT id FROM users WHERE username = ? AND deactivated_at IS NULL LIMIT 1')
        .bind(username)
        .first<{ id: string }>();
      if (!targetUser) {
        return jsonResponse({ error: 'Developer profile not found.' }, 404, request, env, { noStore: true });
      }
      const result = await env.DB
        .prepare(
          `DELETE FROM portfolio_recommendations
           WHERE id = ? AND recipient_user_id = ?
             AND (author_user_id = ? OR recipient_user_id = ?)`,
        )
        .bind(recId, targetUser.id, auth.user.id, auth.user.id)
        .run();
      if (!result.meta.changes) {
        return jsonResponse({ error: 'Recommendation not found.' }, 404, request, env, { noStore: true });
      }
      return jsonResponse({ ok: true, id: recId }, 200, request, env, { noStore: true });
    }

    const recMatch = pathname.match(/^\/api\/portfolio\/([^/]+)\/recommendations$/);
    if (recMatch) {
      const username = safeDecodeSegment(recMatch[1]);
      if (!username) return jsonResponse({ error: 'Invalid username.' }, 400, request, env, { noStore: true });

      if (method === 'GET') {
        const viewer = getOptionalUser ? await getOptionalUser() : null;
        const targetUser = await env.DB
          .prepare('SELECT id FROM users WHERE username = ? AND deactivated_at IS NULL LIMIT 1')
          .bind(username)
          .first<{ id: string }>();
        if (!targetUser) {
          return jsonResponse({ error: 'Developer profile not found.' }, 404, request, env, { noStore: true });
        }
        const profileRow = await env.DB
          .prepare('SELECT is_public FROM portfolio_profiles WHERE user_id = ? LIMIT 1')
          .bind(targetUser.id)
          .first<{ is_public: number }>();
        const isOwner = Boolean(viewer && viewer.id === targetUser.id);
        const isPublic = profileRow ? profileRow.is_public === 1 : true;
        if (!isPublic && !isOwner) {
          return jsonResponse({ error: 'This portfolio is private.', private: true }, 403, request, env, { noStore: true });
        }
        const res = await env.DB
          .prepare(
            `SELECT r.id, r.recipient_user_id, r.author_user_id, r.relationship, r.body, r.is_public, r.created_at,
                    u.username AS author_username, u.display_name AS author_display_name
             FROM portfolio_recommendations r
             JOIN users u ON u.id = r.author_user_id AND u.deactivated_at IS NULL
             WHERE r.recipient_user_id = ?${isOwner ? '' : ' AND r.is_public = 1'}
             ORDER BY r.created_at DESC`,
          )
          .bind(targetUser.id)
          .all<RecommendationRow>();
        return jsonResponse({ recommendations: res.results.map(mapRecommendation) }, 200, request, env, { noStore: true });
      }

      if (method === 'POST') {
        const auth = await requireAuth();
        if (!auth.user) return auth.response;

        const targetUser = await env.DB
          .prepare('SELECT id, username FROM users WHERE username = ? AND deactivated_at IS NULL LIMIT 1')
          .bind(username)
          .first<{ id: string; username: string }>();
        if (!targetUser) {
          return jsonResponse({ error: 'Developer profile not found.' }, 404, request, env, { noStore: true });
        }
        if (targetUser.id === auth.user.id) {
          return jsonResponse({ error: 'You cannot write a recommendation for yourself.' }, 400, request, env, { noStore: true });
        }

        const profileRow = await env.DB
          .prepare('SELECT is_public, contact_preferences FROM portfolio_profiles WHERE user_id = ? LIMIT 1')
          .bind(targetUser.id)
          .first<{ is_public: number; contact_preferences: string }>();
        if (profileRow && profileRow.is_public === 0) {
          return jsonResponse({ error: 'This portfolio is private and not accepting recommendations.' }, 403, request, env, { noStore: true });
        }
        if (profileRow && profileRow.contact_preferences === 'paused') {
          return jsonResponse({ error: 'This developer has paused new portfolio interactions.' }, 403, request, env, { noStore: true });
        }

        const parsed = await readJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status, request, env, { noStore: true });
        if (!isPlainObject(parsed.data)) {
          return jsonResponse({ error: 'Invalid request body.' }, 400, request, env, { noStore: true });
        }
        const relRes = cleanText(parsed.data.relationship, 140);
        const bodyRes = cleanText(parsed.data.body, 2000);
        if (!relRes.ok || relRes.value.length < 2) {
          return jsonResponse({ error: 'Please specify your working relationship (2 to 140 characters).' }, 400, request, env, { noStore: true });
        }
        if (!bodyRes.ok || bodyRes.value.length < 10) {
          return jsonResponse({ error: 'Recommendation text must be between 10 and 2,000 characters.' }, 400, request, env, { noStore: true });
        }

        const id = `rec_${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        await env.DB
          .prepare(
            `INSERT INTO portfolio_recommendations (
               id, recipient_user_id, author_user_id, relationship, body, is_public, created_at
             ) VALUES (?, ?, ?, ?, ?, 1, ?)`,
          )
          .bind(id, targetUser.id, auth.user.id, relRes.value, bodyRes.value, now)
          .run();

        const created = await env.DB
          .prepare(
            `SELECT r.id, r.recipient_user_id, r.author_user_id, r.relationship, r.body, r.is_public, r.created_at,
                    u.username AS author_username, u.display_name AS author_display_name
             FROM portfolio_recommendations r
             JOIN users u ON u.id = r.author_user_id
             WHERE r.id = ? LIMIT 1`,
          )
          .bind(id)
          .first<RecommendationRow>();
        return jsonResponse({ recommendation: created ? mapRecommendation(created) : null }, 201, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
    }

    // -----------------------------------------------------------------------
    // 7. Portfolio Export (/api/portfolio/:username/export)
    // -----------------------------------------------------------------------
    const exportMatch = pathname.match(/^\/api\/portfolio\/([^/]+)\/export$/);
    if (exportMatch && method === 'GET') {
      const username = safeDecodeSegment(exportMatch[1]);
      if (!username) return jsonResponse({ error: 'Invalid username.' }, 400, request, env, { noStore: true });

      const viewer = getOptionalUser ? await getOptionalUser() : null;
      const profileData = await getUserProfileData(env.DB, username);
      if (!profileData) {
        return jsonResponse({ error: 'Developer portfolio not found.' }, 404, request, env, { noStore: true });
      }

      const profileRow = await env.DB
        .prepare('SELECT * FROM portfolio_profiles WHERE user_id = ? LIMIT 1')
        .bind(profileData.user.id)
        .first<PortfolioProfileRow>();
      const portfolio = mapPortfolioProfile(profileRow);
      const isOwner = Boolean(viewer && viewer.id === profileData.user.id);
      if (!portfolio.isPublic && !isOwner) {
        return jsonResponse({ error: 'This portfolio is private.', private: true }, 403, request, env, { noStore: true });
      }

      const items = await loadPortfolioItems(env.DB, profileData.user.id, isOwner);
      const safeFileStem = profileData.user.username.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'developer';

      return jsonResponse(
        {
          exportedAt: new Date().toISOString(),
          user: profileData.user,
          portfolio,
          projects: profileData.projects,
          roles: profileData.roles,
          contributions: profileData.contributions,
          ...items,
        },
        200,
        request,
        env,
        {
          noStore: true,
          extraHeaders: {
            'content-disposition': `attachment; filename="${safeFileStem}-portfolio.json"`,
          },
        },
      );
    }

    // -----------------------------------------------------------------------
    // 8. Public / Owner Portfolio Read (/api/portfolio/:username)
    // -----------------------------------------------------------------------
    const userPortfolioMatch = pathname.match(/^\/api\/portfolio\/([^/]+)$/);
    if (userPortfolioMatch && method === 'GET') {
      const username = safeDecodeSegment(userPortfolioMatch[1]);
      if (!username) return jsonResponse({ error: 'Invalid username.' }, 400, request, env, { noStore: true });

      const viewer = getOptionalUser ? await getOptionalUser() : null;
      const profileData = await getUserProfileData(env.DB, username);
      if (!profileData) {
        return jsonResponse({ error: 'Developer portfolio not found.' }, 404, request, env, { noStore: true });
      }

      const profileRow = await env.DB
        .prepare('SELECT * FROM portfolio_profiles WHERE user_id = ? LIMIT 1')
        .bind(profileData.user.id)
        .first<PortfolioProfileRow>();
      const portfolio = mapPortfolioProfile(profileRow);
      const isOwner = Boolean(viewer && viewer.id === profileData.user.id);
      if (!portfolio.isPublic && !isOwner) {
        return jsonResponse({ error: 'This portfolio is private.', private: true }, 403, request, env, { noStore: true });
      }

      const items = await loadPortfolioItems(env.DB, profileData.user.id, isOwner);

      return jsonResponse(
        {
          private: false,
          user: profileData.user,
          portfolio,
          projects: profileData.projects,
          roles: profileData.roles,
          contributions: profileData.contributions,
          caseStudies: items.caseStudies,
          services: items.services,
          experience: items.experience,
          education: items.education,
          awards: items.awards,
          recommendations: items.recommendations,
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    return null;
  } catch (err) {
    if (isMissingTableError(err)) {
      return pendingMigration(request, env);
    }
    throw err;
  }
}
