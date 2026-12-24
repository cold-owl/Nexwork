/**
 * Additive Cloudflare Workers route handler for Draftwork Professional Identity,
 * External Achievements, Talent Marketplace, Project Contracts & Freelance Economy (migration 0011).
 *
 * Returns null for routes not owned here. Never fabricates verified achievements or live payments.
 * Enforces 401/403 before 501 migration_pending on private/mutating routes.
 */
import { EXTERNAL_PROVIDER_REGISTRY, VERIFICATION_TIER_META } from '../../src/lib/ecoProviders.ts';
import {
  EMPLOYMENT_TYPE_LABELS,
  HIRING_STAGE_LABELS,
  SERVICE_CATEGORY_LABELS,
  type PaymentAdapterStatus,
} from '../../src/lib/ecoMarketplace.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import { handlePortfolioWorkerRoute } from './portfolio.ts';
import { handleV4HiringAchievementsRoute } from './v4HiringAchievements.ts';
import { handleV4MarketplaceRoute } from './v4Marketplace.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type GetOptionalUserFn = () => Promise<UserRow | null>;

function getPaymentStatus(env: Env): PaymentAdapterStatus {
  const configured = Boolean((env as unknown as Record<string, string | undefined>).PAYMENT_PROVIDER_KEY);
  return {
    configured,
    provider: configured ? ((env as unknown as Record<string, string | undefined>).PAYMENT_PROVIDER ?? 'configured') : null,
    mode: configured ? 'sandbox' : 'unconfigured',
    escrowSupported: false,
    cardStorageAllowed: false,
    message: configured
      ? 'Payment provider sandbox credentials detected. Card details are never stored in Draftwork.'
      : 'No marketplace payment provider is configured yet. Real charges and payouts are disabled until a provider is selected, approved, and configured.',
  };
}

function pendingV4(request: Request, env: Env): Response {
  return jsonResponse(
    {
      error: 'This feature requires additive D1 migration 0011_v4_professional_marketplace.sql, which is awaiting production approval.',
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true }
  );
}

export async function handleV4WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser?: GetOptionalUserFn
): Promise<Response | null> {
  // Public stateless registries & honest status
  if (pathname === '/api/achievements/providers' && method === 'GET') {
    return jsonResponse(
      {
        providers: EXTERNAL_PROVIDER_REGISTRY,
        verificationTiers: VERIFICATION_TIER_META,
      },
      200,
      request,
      env
    );
  }

  if (pathname === '/api/payments/status' && method === 'GET') {
    return jsonResponse(getPaymentStatus(env), 200, request, env, { noStore: true });
  }

  if (pathname === '/api/marketplace/meta' && method === 'GET') {
    return jsonResponse(
      {
        employmentTypes: EMPLOYMENT_TYPE_LABELS,
        hiringStages: HIRING_STAGE_LABELS,
        serviceCategories: SERVICE_CATEGORY_LABELS,
      },
      200,
      request,
      env
    );
  }

  // Portfolio & Case Studies (real D1 implementation backed by migration 0011)
  if (pathname.startsWith('/api/portfolio/')) {
    const portfolioResponse = await handlePortfolioWorkerRoute(
      request,
      env,
      pathname,
      method,
      requireAuth,
      getOptionalUser
    );
    if (portfolioResponse) return portfolioResponse;
  }

  // Freelance Marketplace, Orders, Reviews, Payments, Eligibility, Reputation & Disputes (migration 0011)
  const marketplaceResponse = await handleV4MarketplaceRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    getOptionalUser
  );
  if (marketplaceResponse) return marketplaceResponse;

  // Case Studies, External Achievements, Hiring Pipeline, Talent Discovery & Project Contracts (migrations 0009 + 0011)
  const hiringAchResponse = await handleV4HiringAchievementsRoute(
    request,
    env,
    pathname,
    method,
    requireAuth,
    getOptionalUser
  );
  if (hiringAchResponse) return hiringAchResponse;

  // Match all remaining v4 paths requiring migration 0011
  const isV4PrivateOrMutating =
    pathname.startsWith('/api/portfolio/me') ||
    pathname.startsWith('/api/portfolio/case-studies') ||
    pathname.startsWith('/api/portfolio/experience') ||
    pathname.startsWith('/api/portfolio/education') ||
    pathname.startsWith('/api/portfolio/awards') ||
    pathname.startsWith('/api/achievements/me') ||
    pathname.startsWith('/api/achievements/connect') ||
    pathname.startsWith('/api/achievements/connections') ||
    pathname.startsWith('/api/hiring/shortlists') ||
    pathname.startsWith('/api/hiring/pipeline') ||
    pathname.startsWith('/api/hiring/blocked-recruiters') ||
    pathname.startsWith('/api/hiring/privacy') ||
    pathname.startsWith('/api/freelance/seller-profile') ||
    pathname.startsWith('/api/freelance/dashboard') ||
    pathname.startsWith('/api/freelance/orders') ||
    pathname.startsWith('/api/eligibility/') ||
    pathname.startsWith('/api/disputes') ||
    pathname.startsWith('/api/attribution-disputes') ||
    (pathname === '/api/achievements' && method !== 'GET') ||
    (pathname.startsWith('/api/freelance/services') && method !== 'GET') ||
    (pathname.startsWith('/api/contracts') && method !== 'GET') ||
    (pathname.startsWith('/api/portfolio/') && method !== 'GET') ||
    pathname.startsWith('/api/admin/disputes') ||
    pathname.startsWith('/api/admin/attribution-disputes') ||
    pathname.startsWith('/api/admin/achievements');

  if (isV4PrivateOrMutating) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (
      pathname.startsWith('/api/admin/') &&
      auth.user.platform_role !== 'admin' &&
      auth.user.platform_role !== 'moderator'
    ) {
      return jsonResponse({ error: 'Administrator or moderator access is required.' }, 403, request, env, { noStore: true });
    }
    return pendingV4(request, env);
  }

  const isV4PublicRead =
    method === 'GET' &&
    (pathname.startsWith('/api/portfolio/') ||
      pathname.startsWith('/api/case-studies/') ||
      pathname.startsWith('/api/achievements/user/') ||
      pathname.startsWith('/api/hiring/jobs') ||
      pathname.startsWith('/api/hiring/talent') ||
      pathname.startsWith('/api/contracts') ||
      pathname.startsWith('/api/freelance/services') ||
      pathname.startsWith('/api/reputation/'));

  if (isV4PublicRead) {
    if (pathname.startsWith('/api/hiring/talent')) {
      const auth = await requireAuth();
      if (!auth.user) return auth.response;
    }
    return pendingV4(request, env);
  }

  return null;
}
