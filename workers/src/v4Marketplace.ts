/**
 * Cloudflare Workers + D1 handler for Draftwork 4.0 Freelance Services Marketplace,
 * Orders, Verified Reviews, Payment Summaries, Eligibility, Reputation & Disputes.
 *
 * Backed by additive D1 migration 0011_v4_professional_marketplace.sql.
 * Zero card storage, zero custom escrow, strictly parameterized SQL, and full participant RBAC.
 */
import {
  SERVICE_CATEGORY_LABELS,
  calculateOrderBreakdown,
  canTransitionOrderStatus,
  checkListingSpamSignals,
  checkMarketplaceEligibility,
  validateReviewEligibility,
  type PackageTier,
  type ServiceOrderStatus,
} from '../../src/lib/ecoMarketplace.ts';
import { buildUnifiedReputation, type AchievementVerificationStatus } from '../../src/lib/ecoProviders.ts';
import { isMissingSchemaError, isUniqueConstraintError, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type GetOptionalUserFn = () => Promise<UserRow | null>;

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

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'service'
  );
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

function mapServiceRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    slug: String(row.slug),
    sellerUserId: String(row.seller_user_id),
    sellerUsername: row.seller_username ? String(row.seller_username) : undefined,
    sellerDisplayName: row.seller_display_name ? String(row.seller_display_name) : undefined,
    organizationId: row.organization_id ? String(row.organization_id) : null,
    title: String(row.title),
    category: String(row.category),
    description: String(row.description),
    deliverables: safeJsonParse<string[]>(String(row.deliverables_json ?? '[]'), []),
    technologies: safeJsonParse<string[]>(String(row.technologies_json ?? '[]'), []),
    tags: safeJsonParse<string[]>(String(row.tags_json ?? '[]'), []),
    portfolioProjectSlugs: safeJsonParse<string[]>(String(row.portfolio_project_slugs_json ?? '[]'), []),
    buyerRequirements: String(row.buyer_requirements ?? ''),
    startingPriceCents: Number(row.starting_price_cents ?? 0),
    currency: String(row.currency ?? 'USD'),
    deliveryDays: Number(row.delivery_days ?? 7),
    revisionsIncluded: Number(row.revisions_included ?? 1),
    status: String(row.status ?? 'published'),
    isFeatured: Boolean(row.is_featured),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapOrderRow(row: Record<string, unknown>, messages: Array<Record<string, unknown>> = [], deliveries: Array<Record<string, unknown>> = []) {
  return {
    id: String(row.id),
    serviceId: row.service_id ? String(row.service_id) : null,
    packageTier: row.package_tier ? String(row.package_tier) : 'basic',
    buyerUserId: String(row.buyer_user_id),
    sellerUserId: String(row.seller_user_id),
    buyerUsername: row.buyer_username ? String(row.buyer_username) : undefined,
    buyerDisplayName: row.buyer_display_name ? String(row.buyer_display_name) : undefined,
    sellerUsername: row.seller_username ? String(row.seller_username) : undefined,
    sellerDisplayName: row.seller_display_name ? String(row.seller_display_name) : undefined,
    title: String(row.title),
    scopeSummary: String(row.scope_summary ?? ''),
    buyerRequirements: String(row.buyer_requirements ?? ''),
    priceCents: Number(row.price_cents ?? 0),
    currency: String(row.currency ?? 'USD'),
    deliveryDays: Number(row.delivery_days ?? 7),
    revisionsAllowed: Number(row.revisions_allowed ?? 1),
    revisionsUsed: Number(row.revisions_used ?? 0),
    status: String(row.status) as ServiceOrderStatus,
    deliveryNote: String(row.delivery_note ?? ''),
    deliveryEvidenceUrl: row.delivery_evidence_url ? String(row.delivery_evidence_url) : null,
    dueDate: row.due_date ? String(row.due_date) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    messages,
    deliveries,
  };
}

function mapEligibilityRow(row: Record<string, unknown> | null) {
  if (!row) return null;
  return {
    userId: String(row.user_id),
    isAdult18Plus: Boolean(row.is_adult_18_plus),
    jurisdictionCountry: String(row.jurisdiction_country ?? ''),
    acceptedMarketplaceTerms: Boolean(row.accepted_marketplace_terms),
    declaredAt: String(row.declared_at),
  };
}

function mapSellerProfile(row: Record<string, unknown> | null) {
  if (!row) return null;
  return {
    userId: String(row.user_id),
    headline: String(row.headline ?? ''),
    specializations: safeJsonParse<string[]>(String(row.specializations_json ?? '[]'), []),
    availabilityStatus: String(row.availability_status ?? 'available'),
    typicalResponseHours: Number(row.typical_response_hours ?? 24),
    deliveryPreferences: String(row.delivery_preferences ?? ''),
    isActive: Boolean(row.is_active),
    updatedAt: String(row.updated_at),
  };
}

export async function handleV4MarketplaceRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser?: GetOptionalUserFn,
): Promise<Response | null> {
  // --- Payments Order Summary (participants or admin only) ---
  const paySummaryMatch = /^\/api\/payments\/orders\/([^/]+)\/summary$/.exec(pathname);
  if (paySummaryMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const orderId = decodeURIComponent(paySummaryMatch[1]);
    try {
      const order = await env.DB.prepare('SELECT * FROM service_orders WHERE id = ?')
        .bind(orderId)
        .first<Record<string, unknown>>();
      if (!order) return jsonResponse({ error: 'Order not found.' }, 404, request, env);
      if (
        order.buyer_user_id !== auth.user.id &&
        order.seller_user_id !== auth.user.id &&
        !isAdminOrMod(auth.user)
      ) {
        return jsonResponse({ error: 'Only order participants can view this payment summary.' }, 403, request, env, { noStore: true });
      }
      const breakdown = calculateOrderBreakdown(Number(order.price_cents ?? 0), String(order.currency ?? 'USD'));
      const record = await env.DB.prepare('SELECT * FROM marketplace_payment_records WHERE order_id = ? LIMIT 1')
        .bind(orderId)
        .first<Record<string, unknown>>();
      const configured = Boolean((env as unknown as Record<string, string | undefined>).PAYMENT_PROVIDER_KEY);
      return jsonResponse(
        {
          orderId,
          breakdown,
          record: record
            ? {
                id: String(record.id),
                providerName: String(record.provider_name),
                paymentStatus: String(record.payment_status),
                payoutStatus: String(record.payout_status),
                isTestTransaction: Boolean(record.is_test_transaction),
              }
            : null,
          providerStatus: {
            configured,
            mode: configured ? 'sandbox' : 'unconfigured',
            escrowSupported: false,
            cardStorageAllowed: false,
          },
          note: 'No live charge or escrow hold is collected while payments are unconfigured.',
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

  // --- Eligibility Declarations ---
  if (pathname === '/api/eligibility/me' && (method === 'GET' || method === 'PUT')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      if (method === 'GET') {
        const row = await env.DB.prepare('SELECT * FROM user_eligibility_declarations WHERE user_id = ?')
          .bind(auth.user.id)
          .first<Record<string, unknown>>();
        const decl = mapEligibilityRow(row);
        const check = checkMarketplaceEligibility(decl);
        return jsonResponse({ declaration: decl, check }, 200, request, env, { noStore: true });
      }
      const body = await readJsonBody<{
        isAdult18Plus?: boolean;
        jurisdictionCountry?: string;
        acceptedMarketplaceTerms?: boolean;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const isAdult = body.data?.isAdult18Plus === true;
      const accepted = body.data?.acceptedMarketplaceTerms === true;
      const country = String(body.data?.jurisdictionCountry ?? '').trim().slice(0, 80);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_eligibility_declarations (user_id, is_adult_18_plus, jurisdiction_country, accepted_marketplace_terms, declared_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           is_adult_18_plus = excluded.is_adult_18_plus,
           jurisdiction_country = excluded.jurisdiction_country,
           accepted_marketplace_terms = excluded.accepted_marketplace_terms,
           declared_at = excluded.declared_at`,
      )
        .bind(auth.user.id, isAdult ? 1 : 0, country, accepted ? 1 : 0, now)
        .run();
      const decl = {
        userId: auth.user.id,
        isAdult18Plus: isAdult,
        jurisdictionCountry: country,
        acceptedMarketplaceTerms: accepted,
        declaredAt: now,
      };
      return jsonResponse({ declaration: decl, check: checkMarketplaceEligibility(decl) }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- Freelance Seller Profile ---
  if (pathname === '/api/freelance/seller-profile' && (method === 'GET' || method === 'PUT')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      if (method === 'GET') {
        const row = await env.DB.prepare('SELECT * FROM freelance_seller_profiles WHERE user_id = ?')
          .bind(auth.user.id)
          .first<Record<string, unknown>>();
        return jsonResponse({ sellerProfile: mapSellerProfile(row) }, 200, request, env, { noStore: true });
      }
      const body = await readJsonBody<{
        headline?: string;
        specializations?: string[];
        availabilityStatus?: string;
        typicalResponseHours?: number;
        deliveryPreferences?: string;
        isActive?: boolean;
      }>(request);
      if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
      const existing = await env.DB.prepare('SELECT * FROM freelance_seller_profiles WHERE user_id = ?')
        .bind(auth.user.id)
        .first<Record<string, unknown>>();
      const headline = body.data?.headline !== undefined ? String(body.data.headline).trim().slice(0, 160) : String(existing?.headline ?? '');
      const specializations = Array.isArray(body.data?.specializations)
        ? body.data.specializations.map((s) => String(s).trim()).filter(Boolean).slice(0, 12)
        : safeJsonParse<string[]>(String(existing?.specializations_json ?? '[]'), []);
      const rawStatus = String(body.data?.availabilityStatus ?? existing?.availability_status ?? 'available');
      if (!['available', 'limited', 'unavailable'].includes(rawStatus)) {
        return jsonResponse({ error: 'Invalid availability status.' }, 400, request, env);
      }
      const respHours = Math.max(1, Math.min(336, Number(body.data?.typicalResponseHours ?? existing?.typical_response_hours ?? 24) || 24));
      const deliveryPrefs = body.data?.deliveryPreferences !== undefined
        ? String(body.data.deliveryPreferences).trim().slice(0, 500)
        : String(existing?.delivery_preferences ?? '');
      const isActive = body.data?.isActive !== undefined ? Boolean(body.data.isActive) : Boolean(existing?.is_active ?? 1);
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO freelance_seller_profiles (user_id, headline, specializations_json, availability_status, typical_response_hours, delivery_preferences, is_active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           headline = excluded.headline,
           specializations_json = excluded.specializations_json,
           availability_status = excluded.availability_status,
           typical_response_hours = excluded.typical_response_hours,
           delivery_preferences = excluded.delivery_preferences,
           is_active = excluded.is_active,
           updated_at = excluded.updated_at`,
      )
        .bind(auth.user.id, headline, JSON.stringify(specializations), rawStatus, respHours, deliveryPrefs, isActive ? 1 : 0, now)
        .run();
      return jsonResponse(
        {
          sellerProfile: {
            userId: auth.user.id,
            headline,
            specializations,
            availabilityStatus: rawStatus,
            typicalResponseHours: respHours,
            deliveryPreferences: deliveryPrefs,
            isActive,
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

  // --- Freelance Services Browse & Create ---
  if (pathname === '/api/freelance/services' && method === 'GET') {
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const category = (url.searchParams.get('category') ?? '').trim();
    const sort = (url.searchParams.get('sort') ?? 'recent').trim();
    try {
      const params: unknown[] = [];
      let sql = `SELECT s.*, u.username AS seller_username, u.display_name AS seller_display_name
                 FROM service_listings s
                 JOIN users u ON u.id = s.seller_user_id
                 WHERE s.status = 'published' AND u.deactivated_at IS NULL`;
      if (category && category !== 'all') {
        sql += ' AND s.category = ?';
        params.push(category);
      }
      if (q) {
        sql += ' AND (LOWER(s.title) LIKE ? OR LOWER(s.description) LIKE ? OR LOWER(s.technologies_json) LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like);
      }
      if (sort === 'price_asc') sql += ' ORDER BY s.starting_price_cents ASC, s.created_at DESC';
      else if (sort === 'price_desc') sql += ' ORDER BY s.starting_price_cents DESC, s.created_at DESC';
      else sql += ' ORDER BY s.is_featured DESC, s.created_at DESC';
      sql += ' LIMIT 100';
      const res = await env.DB.prepare(sql).bind(...params).all<Record<string, unknown>>();
      return jsonResponse({ services: res.results.map(mapServiceRow) }, 200, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/freelance/services' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<Record<string, unknown>>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const title = String(body.data?.title ?? '').trim().slice(0, 140);
    const description = String(body.data?.description ?? '').trim().slice(0, 4000);
    const category = String(body.data?.category ?? 'development').trim();
    const startingPriceCents = Number(body.data?.startingPriceCents ?? 0);
    const deliveryDays = Number(body.data?.deliveryDays ?? 7);
    const revisionsIncluded = Number(body.data?.revisionsIncluded ?? 1);
    const status = ['draft', 'published', 'paused'].includes(String(body.data?.status ?? 'published'))
      ? String(body.data?.status ?? 'published')
      : 'published';

    if (title.length < 4 || description.length < 15) {
      return jsonResponse({ error: 'Provide a clear service title and description (at least 15 characters).' }, 400, request, env);
    }
    if (!Object.prototype.hasOwnProperty.call(SERVICE_CATEGORY_LABELS, category)) {
      return jsonResponse({ error: 'Invalid service category.' }, 400, request, env);
    }
    if (!Number.isFinite(startingPriceCents) || startingPriceCents < 500) {
      return jsonResponse({ error: 'Starting price must be at least $5 (500 cents).' }, 400, request, env);
    }
    if (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 365) {
      return jsonResponse({ error: 'Delivery days must be between 1 and 365.' }, 400, request, env);
    }
    if (!Number.isInteger(revisionsIncluded) || revisionsIncluded < 0 || revisionsIncluded > 20) {
      return jsonResponse({ error: 'Revisions must be between 0 and 20.' }, 400, request, env);
    }
    const spamSignals = checkListingSpamSignals(title, description);
    if (spamSignals.length > 0) {
      return jsonResponse({ error: `Listing blocked by quality check: ${spamSignals.join(', ')}` }, 400, request, env);
    }

    try {
      const eligRow = await env.DB.prepare('SELECT * FROM user_eligibility_declarations WHERE user_id = ?')
        .bind(auth.user.id)
        .first<Record<string, unknown>>();
      const eligCheck = checkMarketplaceEligibility(mapEligibilityRow(eligRow));
      if (status === 'published' && !eligCheck.eligible) {
        return jsonResponse(
          { error: eligCheck.reason || 'Complete your marketplace eligibility declaration before publishing services.' },
          403,
          request,
          env,
          { noStore: true },
        );
      }
      const id = `svc_${crypto.randomUUID()}`;
      const baseSlug = slugify(title);
      const slug = `${baseSlug}-${id.slice(-6)}`;
      const deliverables = Array.isArray(body.data?.deliverables)
        ? body.data.deliverables.map((x) => String(x).trim()).filter(Boolean).slice(0, 15)
        : [];
      const technologies = Array.isArray(body.data?.technologies)
        ? body.data.technologies.map((x) => String(x).trim()).filter(Boolean).slice(0, 20)
        : [];
      const tags = Array.isArray(body.data?.tags)
        ? body.data.tags.map((x) => String(x).trim()).filter(Boolean).slice(0, 15)
        : [];
      const portfolioProjectSlugs = Array.isArray(body.data?.portfolioProjectSlugs)
        ? body.data.portfolioProjectSlugs.map((x) => String(x).trim()).filter(Boolean).slice(0, 10)
        : [];
      const buyerRequirements = String(body.data?.buyerRequirements ?? '').trim().slice(0, 1500);
      const currency = String(body.data?.currency ?? 'USD').trim().toUpperCase().slice(0, 6) || 'USD';
      const now = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO service_listings (
           id, slug, seller_user_id, title, category, description, deliverables_json, technologies_json,
           tags_json, portfolio_project_slugs_json, buyer_requirements, starting_price_cents, currency,
           delivery_days, revisions_included, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          id,
          slug,
          auth.user.id,
          title,
          category,
          description,
          JSON.stringify(deliverables),
          JSON.stringify(technologies),
          JSON.stringify(tags),
          JSON.stringify(portfolioProjectSlugs),
          buyerRequirements,
          Math.round(startingPriceCents),
          currency,
          deliveryDays,
          revisionsIncluded,
          status,
          now,
          now,
        )
        .run();

      const created = await env.DB.prepare(
        `SELECT s.*, u.username AS seller_username, u.display_name AS seller_display_name
         FROM service_listings s JOIN users u ON u.id = s.seller_user_id WHERE s.id = ?`,
      )
        .bind(id)
        .first<Record<string, unknown>>();
      return jsonResponse({ service: created ? mapServiceRow(created) : { id, slug } }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- Save/Unsave Service ---
  const saveSvcMatch = /^\/api\/freelance\/services\/([^/]+)\/save$/.exec(pathname);
  if (saveSvcMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const slug = decodeURIComponent(saveSvcMatch[1]);
    try {
      const svc = await env.DB.prepare('SELECT id FROM service_listings WHERE slug = ?')
        .bind(slug)
        .first<{ id: string }>();
      if (!svc) return jsonResponse({ error: 'Service not found.' }, 404, request, env);
      const existing = await env.DB.prepare('SELECT user_id FROM service_saved WHERE user_id = ? AND service_id = ?')
        .bind(auth.user.id, svc.id)
        .first();
      if (existing) {
        await env.DB.prepare('DELETE FROM service_saved WHERE user_id = ? AND service_id = ?')
          .bind(auth.user.id, svc.id)
          .run();
        return jsonResponse({ saved: false }, 200, request, env, { noStore: true });
      }
      await env.DB.prepare('INSERT INTO service_saved (user_id, service_id, created_at) VALUES (?, ?, ?)')
        .bind(auth.user.id, svc.id, new Date().toISOString())
        .run();
      return jsonResponse({ saved: true }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- Single Service Detail ---
  const svcDetailMatch = /^\/api\/freelance\/services\/([^/]+)$/.exec(pathname);
  if (svcDetailMatch && method === 'GET') {
    const slug = decodeURIComponent(svcDetailMatch[1]);
    try {
      const row = await env.DB.prepare(
        `SELECT s.*, u.username AS seller_username, u.display_name AS seller_display_name
         FROM service_listings s JOIN users u ON u.id = s.seller_user_id WHERE s.slug = ?`,
      )
        .bind(slug)
        .first<Record<string, unknown>>();
      if (!row) return jsonResponse({ error: 'Service not found.' }, 404, request, env);
      const viewer = getOptionalUser ? await getOptionalUser() : null;
      if (row.status !== 'published' && viewer?.id !== row.seller_user_id && !(viewer && isAdminOrMod(viewer))) {
        return jsonResponse({ error: 'Service not found.' }, 404, request, env);
      }
      const [reviewsRes, savedRow] = await Promise.all([
        env.DB.prepare(
          `SELECT r.*, u.username AS reviewer_username, u.display_name AS reviewer_display_name
           FROM service_reviews r JOIN users u ON u.id = r.reviewer_user_id
           WHERE r.service_id = ? ORDER BY r.created_at DESC LIMIT 50`,
        )
          .bind(String(row.id))
          .all<Record<string, unknown>>(),
        viewer
          ? env.DB.prepare('SELECT user_id FROM service_saved WHERE user_id = ? AND service_id = ?')
              .bind(viewer.id, String(row.id))
              .first()
          : Promise.resolve(null),
      ]);
      const reviews = reviewsRes.results.map((r) => ({
        id: String(r.id),
        orderId: String(r.order_id),
        reviewerUserId: String(r.reviewer_user_id),
        reviewerUsername: String(r.reviewer_username ?? ''),
        reviewerDisplayName: String(r.reviewer_display_name ?? ''),
        rating: Number(r.rating),
        comment: String(r.comment),
        createdAt: String(r.created_at),
      }));
      return jsonResponse({ service: mapServiceRow(row), reviews, isSaved: Boolean(savedRow) }, 200, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- Buyer & Seller Dashboards ---
  if (pathname === '/api/freelance/dashboard/buyer' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const [ordersRes, savedRes, reviewsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT o.*, b.username AS buyer_username, b.display_name AS buyer_display_name,
                  s.username AS seller_username, s.display_name AS seller_display_name
           FROM service_orders o
           JOIN users b ON b.id = o.buyer_user_id
           JOIN users s ON s.id = o.seller_user_id
           WHERE o.buyer_user_id = ? ORDER BY o.updated_at DESC LIMIT 100`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT sl.*, u.username AS seller_username, u.display_name AS seller_display_name
           FROM service_saved ss
           JOIN service_listings sl ON sl.id = ss.service_id
           JOIN users u ON u.id = sl.seller_user_id
           WHERE ss.user_id = ? ORDER BY ss.created_at DESC LIMIT 100`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare('SELECT order_id FROM service_reviews WHERE reviewer_user_id = ?')
          .bind(auth.user.id)
          .all<{ order_id: string }>(),
      ]);
      const orders = await hydrateOrders(env, ordersRes.results);
      return jsonResponse(
        {
          orders,
          savedServices: savedRes.results.map(mapServiceRow),
          reviewsGiven: reviewsRes.results.map((r) => ({ orderId: r.order_id })),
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

  if (pathname === '/api/freelance/dashboard/seller' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const [servicesRes, ordersRes, sellerRow] = await Promise.all([
        env.DB.prepare(
          `SELECT s.*, u.username AS seller_username, u.display_name AS seller_display_name
           FROM service_listings s JOIN users u ON u.id = s.seller_user_id
           WHERE s.seller_user_id = ? ORDER BY s.updated_at DESC LIMIT 100`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT o.*, b.username AS buyer_username, b.display_name AS buyer_display_name,
                  s.username AS seller_username, s.display_name AS seller_display_name
           FROM service_orders o
           JOIN users b ON b.id = o.buyer_user_id
           JOIN users s ON s.id = o.seller_user_id
           WHERE o.seller_user_id = ? ORDER BY o.updated_at DESC LIMIT 100`,
        )
          .bind(auth.user.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM freelance_seller_profiles WHERE user_id = ?')
          .bind(auth.user.id)
          .first<Record<string, unknown>>(),
      ]);
      const orders = await hydrateOrders(env, ordersRes.results);
      const completed = orders.filter((o) => o.status === 'completed').length;
      const active = orders.filter((o) => ['requested', 'confirmed', 'requirements_submitted', 'in_progress', 'delivered', 'revision_requested'].includes(o.status)).length;
      return jsonResponse(
        {
          services: servicesRes.results.map(mapServiceRow),
          orders,
          sellerProfile: mapSellerProfile(sellerRow),
          stats: { active, completed, totalListings: servicesRes.results.length },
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

  // --- Orders Create / Detail / Transition / Messages / Review ---
  if (pathname === '/api/freelance/orders' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{
      serviceSlug?: string;
      packageTier?: PackageTier;
      scopeSummary?: string;
      buyerRequirements?: string;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const serviceSlug = String(body.data?.serviceSlug ?? '').trim();
    if (!serviceSlug) return jsonResponse({ error: 'serviceSlug is required.' }, 400, request, env);
    try {
      const svc = await env.DB.prepare('SELECT * FROM service_listings WHERE slug = ? AND status = ?')
        .bind(serviceSlug, 'published')
        .first<Record<string, unknown>>();
      if (!svc) return jsonResponse({ error: 'Service listing not found or unavailable.' }, 404, request, env);
      if (svc.seller_user_id === auth.user.id) {
        return jsonResponse({ error: 'You cannot order your own service.' }, 400, request, env);
      }
      const tier = ['basic', 'standard', 'premium'].includes(String(body.data?.packageTier ?? 'basic'))
        ? String(body.data?.packageTier ?? 'basic')
        : 'basic';
      const scopeSummary = String(body.data?.scopeSummary ?? svc.title).trim().slice(0, 1200) || String(svc.title);
      const buyerRequirements = String(body.data?.buyerRequirements ?? '').trim().slice(0, 2000);
      const id = `ord_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const priceCents = Number(svc.starting_price_cents ?? 0);
      const currency = String(svc.currency ?? 'USD');
      await env.DB.prepare(
        `INSERT INTO service_orders (
           id, service_id, package_tier, buyer_user_id, seller_user_id, title, scope_summary,
           buyer_requirements, price_cents, currency, delivery_days, revisions_allowed, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?)`,
      )
        .bind(
          id,
          String(svc.id),
          tier,
          auth.user.id,
          String(svc.seller_user_id),
          String(svc.title),
          scopeSummary,
          buyerRequirements,
          priceCents,
          currency,
          Number(svc.delivery_days ?? 7),
          Number(svc.revisions_included ?? 1),
          now,
          now,
        )
        .run();
      const breakdown = calculateOrderBreakdown(priceCents, currency);
      await env.DB.prepare(
        `INSERT INTO marketplace_payment_records (
           id, order_id, provider_name, currency, subtotal_cents, platform_fee_cents,
           total_cents, seller_net_cents, payment_status, payout_status, is_test_transaction, created_at, updated_at
         ) VALUES (?, ?, 'unconfigured', ?, ?, ?, ?, ?, 'not_collected', 'not_applicable', 1, ?, ?)`,
      )
        .bind(
          `pay_${crypto.randomUUID()}`,
          id,
          currency,
          breakdown.subtotalCents,
          breakdown.platformFeeCents,
          breakdown.totalCents,
          breakdown.sellerNetCents,
          now,
          now,
        )
        .run();
      const created = await env.DB.prepare(
        `SELECT o.*, b.username AS buyer_username, b.display_name AS buyer_display_name,
                s.username AS seller_username, s.display_name AS seller_display_name
         FROM service_orders o JOIN users b ON b.id = o.buyer_user_id JOIN users s ON s.id = o.seller_user_id
         WHERE o.id = ?`,
      )
        .bind(id)
        .first<Record<string, unknown>>();
      return jsonResponse({ order: created ? mapOrderRow(created) : { id } }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const orderDetailMatch = /^\/api\/freelance\/orders\/([^/]+)$/.exec(pathname);
  if (orderDetailMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const orderId = decodeURIComponent(orderDetailMatch[1]);
    try {
      const row = await env.DB.prepare(
        `SELECT o.*, b.username AS buyer_username, b.display_name AS buyer_display_name,
                s.username AS seller_username, s.display_name AS seller_display_name
         FROM service_orders o JOIN users b ON b.id = o.buyer_user_id JOIN users s ON s.id = o.seller_user_id
         WHERE o.id = ?`,
      )
        .bind(orderId)
        .first<Record<string, unknown>>();
      if (!row) return jsonResponse({ error: 'Order not found.' }, 404, request, env);
      if (row.buyer_user_id !== auth.user.id && row.seller_user_id !== auth.user.id && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only order participants can view this order.' }, 403, request, env, { noStore: true });
      }
      const [hydrated] = await hydrateOrders(env, [row]);
      return jsonResponse({ order: hydrated }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const orderTransitionMatch = /^\/api\/freelance\/orders\/([^/]+)\/transition$/.exec(pathname);
  if (orderTransitionMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const orderId = decodeURIComponent(orderTransitionMatch[1]);
    const body = await readJsonBody<{ status?: ServiceOrderStatus; deliveryNote?: string; deliveryEvidenceUrl?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const targetStatus = String(body.data?.status ?? '') as ServiceOrderStatus;
    const evCheck = sanitizeHttpUrl(body.data?.deliveryEvidenceUrl);
    if (!evCheck.ok) return jsonResponse({ error: evCheck.error }, 400, request, env);
    try {
      const order = await env.DB.prepare('SELECT * FROM service_orders WHERE id = ?')
        .bind(orderId)
        .first<Record<string, unknown>>();
      if (!order) return jsonResponse({ error: 'Order not found.' }, 404, request, env);
      const isBuyer = order.buyer_user_id === auth.user.id;
      const isSeller = order.seller_user_id === auth.user.id;
      if (!isBuyer && !isSeller && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only order participants can transition this order.' }, 403, request, env, { noStore: true });
      }
      const currentStatus = String(order.status) as ServiceOrderStatus;
      if (!canTransitionOrderStatus(currentStatus, targetStatus)) {
        return jsonResponse({ error: `Cannot transition order from ${currentStatus} to ${targetStatus}.` }, 409, request, env);
      }
      if (targetStatus === 'delivered' && !isSeller && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only the seller can mark an order as delivered.' }, 403, request, env, { noStore: true });
      }
      if ((targetStatus === 'completed' || targetStatus === 'revision_requested') && !isBuyer && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only the buyer can accept delivery or request revisions.' }, 403, request, env, { noStore: true });
      }
      const deliveryNote = body.data?.deliveryNote !== undefined
        ? String(body.data.deliveryNote).trim().slice(0, 2000)
        : String(order.delivery_note ?? '');
      const revisionsUsed = targetStatus === 'revision_requested'
        ? Number(order.revisions_used ?? 0) + 1
        : Number(order.revisions_used ?? 0);
      const now = new Date().toISOString();
      const completedAt = targetStatus === 'completed' ? now : order.completed_at ? String(order.completed_at) : null;
      await env.DB.prepare(
        `UPDATE service_orders
         SET status = ?, delivery_note = ?, delivery_evidence_url = COALESCE(?, delivery_evidence_url),
             revisions_used = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(targetStatus, deliveryNote, evCheck.value, revisionsUsed, completedAt, now, orderId)
        .run();
      if (targetStatus === 'delivered') {
        const roundCnt = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM service_deliveries WHERE order_id = ?')
          .bind(orderId)
          .first<{ cnt: number }>();
        await env.DB.prepare(
          `INSERT INTO service_deliveries (id, order_id, seller_user_id, summary, evidence_url, round_number, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(`dlv_${crypto.randomUUID()}`, orderId, auth.user.id, deliveryNote || 'Delivered', evCheck.value, Number(roundCnt?.cnt ?? 0) + 1, now)
          .run();
      }
      return jsonResponse({ ok: true, status: targetStatus, updatedAt: now }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const orderMsgMatch = /^\/api\/freelance\/orders\/([^/]+)\/messages$/.exec(pathname);
  if (orderMsgMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const orderId = decodeURIComponent(orderMsgMatch[1]);
    const body = await readJsonBody<{ body?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const msgBody = String(body.data?.body ?? '').trim().slice(0, 2000);
    if (!msgBody) return jsonResponse({ error: 'Message body is required.' }, 400, request, env);
    try {
      const order = await env.DB.prepare('SELECT buyer_user_id, seller_user_id FROM service_orders WHERE id = ?')
        .bind(orderId)
        .first<{ buyer_user_id: string; seller_user_id: string }>();
      if (!order) return jsonResponse({ error: 'Order not found.' }, 404, request, env);
      if (order.buyer_user_id !== auth.user.id && order.seller_user_id !== auth.user.id && !isAdminOrMod(auth.user)) {
        return jsonResponse({ error: 'Only order participants can post messages.' }, 403, request, env, { noStore: true });
      }
      const id = `omsg_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO service_order_messages (id, order_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(id, orderId, auth.user.id, msgBody, now)
        .run();
      await env.DB.prepare('UPDATE service_orders SET updated_at = ? WHERE id = ?').bind(now, orderId).run();
      return jsonResponse(
        {
          message: {
            id,
            orderId,
            senderUserId: auth.user.id,
            senderUsername: auth.user.username,
            senderDisplayName: auth.user.display_name,
            body: msgBody,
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

  const orderReviewMatch = /^\/api\/freelance\/orders\/([^/]+)\/review$/.exec(pathname);
  if (orderReviewMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const orderId = decodeURIComponent(orderReviewMatch[1]);
    const body = await readJsonBody<{ rating?: number; comment?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const rating = Number(body.data?.rating ?? 0);
    const comment = String(body.data?.comment ?? '').trim().slice(0, 1500);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length < 8) {
      return jsonResponse({ error: 'Provide a rating (1-5) and review comment (at least 8 characters).' }, 400, request, env);
    }
    try {
      const order = await env.DB.prepare('SELECT * FROM service_orders WHERE id = ?')
        .bind(orderId)
        .first<Record<string, unknown>>();
      if (!order) return jsonResponse({ error: 'Order not found.' }, 404, request, env);
      const existingRes = await env.DB.prepare('SELECT reviewer_user_id FROM service_reviews WHERE order_id = ?')
        .bind(orderId)
        .all<{ reviewer_user_id: string }>();
      const buyerUserId = String(order.buyer_user_id);
      const sellerUserId = String(order.seller_user_id);
      const isParticipant = auth.user.id === buyerUserId || auth.user.id === sellerUserId;
      const eligibility = validateReviewEligibility({
        orderStatus: String(order.status) as ServiceOrderStatus,
        reviewerUserId: auth.user.id,
        buyerUserId,
        sellerUserId,
        existingReviewerIds: (existingRes.results ?? []).map((r) => r.reviewer_user_id),
      });
      if (!eligibility.ok) {
        const status = isParticipant ? 409 : 403;
        return jsonResponse({ error: eligibility.error ?? 'Review not allowed.' }, status, request, env, { noStore: true });
      }
      const subjectUserId = buyerUserId === auth.user.id ? sellerUserId : buyerUserId;
      const id = `rev_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO service_reviews (id, order_id, service_id, reviewer_user_id, subject_user_id, rating, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, orderId, order.service_id ? String(order.service_id) : null, auth.user.id, subjectUserId, rating, comment, now)
        .run();
      return jsonResponse({ review: { id, orderId, rating, comment, createdAt: now } }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      if (isUniqueConstraintError(err)) return jsonResponse({ error: 'You already reviewed this order.' }, 409, request, env);
      throw err;
    }
  }

  // --- Unified Reputation ---
  const repMatch = /^\/api\/reputation\/([^/]+)$/.exec(pathname);
  if (repMatch && method === 'GET') {
    const username = decodeURIComponent(repMatch[1]);
    try {
      const target = await env.DB.prepare('SELECT id, username, display_name FROM users WHERE LOWER(username) = LOWER(?) AND deactivated_at IS NULL')
        .bind(username)
        .first<{ id: string; username: string; display_name: string }>();
      if (!target) return jsonResponse({ error: 'User not found.' }, 404, request, env);
      const [
        contribTotal,
        maintainerCnt,
        ghVerifiedCnt,
        ordersCnt,
        reviewAgg,
        extRes,
        caseStudiesCnt,
        awardsCnt,
      ] = await Promise.all([
        env.DB.prepare('SELECT COUNT(*) AS cnt FROM contributions WHERE user_id = ?')
          .bind(target.id).first<{ cnt: number }>(),
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM contributions WHERE user_id = ? AND verification_status = 'maintainer_approved'")
          .bind(target.id).first<{ cnt: number }>(),
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM contributions WHERE user_id = ? AND verification_status = 'automatically_verified'")
          .bind(target.id).first<{ cnt: number }>(),
        env.DB.prepare("SELECT COUNT(*) AS cnt FROM service_orders WHERE seller_user_id = ? AND status = 'completed'")
          .bind(target.id).first<{ cnt: number }>(),
        env.DB.prepare('SELECT COUNT(*) AS cnt, AVG(rating) AS avg_rating FROM service_reviews WHERE subject_user_id = ?')
          .bind(target.id).first<{ cnt: number; avg_rating: number | null }>(),
        env.DB.prepare('SELECT verification_status FROM external_achievements WHERE user_id = ? AND is_public = 1')
          .bind(target.id).all<{ verification_status: AchievementVerificationStatus }>(),
        env.DB.prepare('SELECT COUNT(*) AS cnt FROM portfolio_case_studies WHERE user_id = ? AND is_public = 1')
          .bind(target.id).first<{ cnt: number }>(),
        env.DB.prepare('SELECT COUNT(*) AS cnt FROM portfolio_awards WHERE user_id = ? AND is_public = 1')
          .bind(target.id).first<{ cnt: number }>(),
      ]);
      const extRows = extRes.results ?? [];
      const verifiedExternal = extRows.filter(
        (r) => r.verification_status === 'provider_verified' || r.verification_status === 'evidence_verified',
      ).length;
      const reputation = buildUnifiedReputation({
        draftworkContributions: Number(contribTotal?.cnt ?? 0),
        maintainerApproved: Number(maintainerCnt?.cnt ?? 0),
        autoVerifiedGithub: Number(ghVerifiedCnt?.cnt ?? 0),
        externalAchievementsTotal: extRows.length,
        externalAchievementsVerified: verifiedExternal,
        completedFreelanceOrders: Number(ordersCnt?.cnt ?? 0),
        verifiedClientReviews: Number(reviewAgg?.cnt ?? 0),
        averageServiceRating: reviewAgg?.avg_rating !== null && reviewAgg?.avg_rating !== undefined ? Number(reviewAgg.avg_rating) : null,
        mentorshipSessionsOrAccepted: 0,
        communityPosts: 0,
        publishedCaseStudies: Number(caseStudiesCnt?.cnt ?? 0),
        awardsCount: Number(awardsCnt?.cnt ?? 0),
      });
      return jsonResponse({ user: { id: target.id, username: target.username, displayName: target.display_name }, reputation }, 200, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  // --- Marketplace Disputes & Attribution Disputes ---
  if (pathname === '/api/disputes' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ orderId?: string; serviceId?: string; targetType?: string; reason?: string; evidenceUrl?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const allowedTargets = new Set(['order', 'service', 'buyer', 'seller', 'opportunity', 'achievement', 'impersonation']);
    const targetType = String(body.data?.targetType ?? 'order');
    const reason = String(body.data?.reason ?? '').trim().slice(0, 2000);
    if (!allowedTargets.has(targetType) || reason.length < 10) {
      return jsonResponse({ error: 'Provide a valid targetType and detailed reason (at least 10 characters).' }, 400, request, env);
    }
    const evCheck = sanitizeHttpUrl(body.data?.evidenceUrl);
    if (!evCheck.ok) return jsonResponse({ error: evCheck.error }, 400, request, env);
    try {
      const id = `dsp_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO marketplace_disputes (id, order_id, service_id, reporter_user_id, target_type, reason, evidence_url, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
        .bind(id, body.data?.orderId ?? null, body.data?.serviceId ?? null, auth.user.id, targetType, reason, evCheck.value, now)
        .run();
      return jsonResponse({ dispute: { id, targetType, reason, status: 'open', createdAt: now } }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/disputes/mine' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    try {
      const res = await env.DB.prepare('SELECT * FROM marketplace_disputes WHERE reporter_user_id = ? ORDER BY created_at DESC LIMIT 100')
        .bind(auth.user.id).all<Record<string, unknown>>();
      return jsonResponse({ disputes: res.results.map(mapDisputeRow) }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/admin/disputes' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    try {
      const res = await env.DB.prepare('SELECT * FROM marketplace_disputes ORDER BY created_at DESC LIMIT 200')
        .all<Record<string, unknown>>();
      return jsonResponse({ disputes: res.results.map(mapDisputeRow) }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  const resolveDisputeMatch = /^\/api\/admin\/disputes\/([^/]+)\/resolve$/.exec(pathname);
  if (resolveDisputeMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    const id = decodeURIComponent(resolveDisputeMatch[1]);
    const body = await readJsonBody<{ status?: string; resolutionNote?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const status = ['reviewing', 'resolved', 'dismissed'].includes(String(body.data?.status ?? 'resolved'))
      ? String(body.data?.status ?? 'resolved')
      : 'resolved';
    const note = String(body.data?.resolutionNote ?? '').trim().slice(0, 2000);
    try {
      const now = new Date().toISOString();
      const res = await env.DB.prepare(
        `UPDATE marketplace_disputes SET status = ?, resolution_note = ?, resolved_by_user_id = ?, resolved_at = ? WHERE id = ?`,
      ).bind(status, note, auth.user.id, now, id).run();
      if (!Number(res.meta?.changes ?? 0)) return jsonResponse({ error: 'Dispute not found.' }, 404, request, env);
      return jsonResponse({ ok: true, id, status, resolutionNote: note, resolvedAt: now }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/attribution-disputes' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ subjectType?: string; subjectId?: string; explanation?: string; evidenceUrl?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
    const allowedSubjects = new Set(['contribution', 'case_study', 'external_achievement', 'project_role']);
    const subjectType = String(body.data?.subjectType ?? '');
    const subjectId = String(body.data?.subjectId ?? '').trim();
    const explanation = String(body.data?.explanation ?? '').trim().slice(0, 2000);
    if (!allowedSubjects.has(subjectType) || !subjectId || explanation.length < 10) {
      return jsonResponse({ error: 'Valid subjectType, subjectId, and explanation (at least 10 characters) are required.' }, 400, request, env);
    }
    const evCheck = sanitizeHttpUrl(body.data?.evidenceUrl);
    if (!evCheck.ok) return jsonResponse({ error: evCheck.error }, 400, request, env);
    try {
      const id = `adsp_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO attribution_disputes (id, requester_user_id, subject_type, subject_id, explanation, evidence_url, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
      ).bind(id, auth.user.id, subjectType, subjectId, explanation, evCheck.value, now).run();
      return jsonResponse({ dispute: { id, subjectType, subjectId, status: 'open', createdAt: now } }, 201, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  if (pathname === '/api/admin/attribution-disputes' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isAdminOrMod(auth.user)) return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    try {
      const res = await env.DB.prepare('SELECT * FROM attribution_disputes ORDER BY created_at DESC LIMIT 200')
        .all<Record<string, unknown>>();
      return jsonResponse({ disputes: res.results }, 200, request, env, { noStore: true });
    } catch (err) {
      if (isMissingSchemaError(err)) return pendingV4(request, env);
      throw err;
    }
  }

  return null;
}

function mapDisputeRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    orderId: r.order_id ? String(r.order_id) : null,
    serviceId: r.service_id ? String(r.service_id) : null,
    reporterUserId: String(r.reporter_user_id),
    targetType: String(r.target_type),
    reason: String(r.reason),
    evidenceUrl: r.evidence_url ? String(r.evidence_url) : null,
    status: String(r.status),
    resolutionNote: String(r.resolution_note ?? ''),
    resolvedByUserId: r.resolved_by_user_id ? String(r.resolved_by_user_id) : null,
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  };
}

async function hydrateOrders(env: Env, rows: Array<Record<string, unknown>>) {
  if (rows.length === 0) return [];
  const orderIds = rows.map((r) => String(r.id));
  const placeholders = orderIds.map(() => '?').join(', ');
  const [msgsRes, dlvRes] = await Promise.all([
    env.DB.prepare(
      `SELECT m.*, u.username AS sender_username, u.display_name AS sender_display_name
       FROM service_order_messages m JOIN users u ON u.id = m.sender_user_id
       WHERE m.order_id IN (${placeholders}) ORDER BY m.created_at ASC`,
    )
      .bind(...orderIds)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT * FROM service_deliveries WHERE order_id IN (${placeholders}) ORDER BY round_number ASC`,
    )
      .bind(...orderIds)
      .all<Record<string, unknown>>(),
  ]);
  const msgByOrder = new Map<string, Array<Record<string, unknown>>>();
  for (const m of msgsRes.results) {
    const oid = String(m.order_id);
    if (!msgByOrder.has(oid)) msgByOrder.set(oid, []);
    msgByOrder.get(oid)!.push({
      id: String(m.id),
      orderId: oid,
      senderUserId: String(m.sender_user_id),
      senderUsername: String(m.sender_username ?? ''),
      senderDisplayName: String(m.sender_display_name ?? ''),
      body: String(m.body),
      createdAt: String(m.created_at),
    });
  }
  const dlvByOrder = new Map<string, Array<Record<string, unknown>>>();
  for (const d of dlvRes.results) {
    const oid = String(d.order_id);
    if (!dlvByOrder.has(oid)) dlvByOrder.set(oid, []);
    dlvByOrder.get(oid)!.push({
      id: String(d.id),
      orderId: oid,
      sellerUserId: String(d.seller_user_id),
      summary: String(d.summary),
      evidenceUrl: d.evidence_url ? String(d.evidence_url) : null,
      roundNumber: Number(d.round_number ?? 1),
      createdAt: String(d.created_at),
    });
  }
  return rows.map((r) => mapOrderRow(r, msgByOrder.get(String(r.id)) ?? [], dlvByOrder.get(String(r.id)) ?? []));
}
