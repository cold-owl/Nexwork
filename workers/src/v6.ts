import {
  ALLOWED_SPDX_LICENSES,
  DRAFTWORK_EXTENSION_API_VERSION,
  EXTENSION_KIND_META,
  EXTENSION_PERMISSION_SCOPES,
} from '../../src/lib/ecoExtensions.ts';
import { CREDIT_POLICY } from '../../src/lib/ecoCredits.ts';
import { getCloudProviderRegistry } from '../../src/lib/ecoCloud.ts';
import { EXTENSION_QUALIFICATION_TIERS } from '../../src/lib/ecosystem.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration 0013 (Extensions & Credits), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: '0013_v6_extensions_credits.sql',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

/**
 * Cloudflare Worker parity handler for Extensions Registry (/api/extensions/*),
 * Draftwork Credits (/api/credits/*), and Draftwork Cloud control-plane (/api/cloud/*).
 * Enforces 401/403 authentication and role checks BEFORE returning 501 migration_pending.
 */
export async function handleV6WorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  const isExtensions = pathname.startsWith('/api/extensions');
  const isCredits = pathname.startsWith('/api/credits');
  const isCloud = pathname.startsWith('/api/cloud');
  if (!isExtensions && !isCredits && !isCloud) return null;

  const envMap = env as unknown as Record<string, string | undefined>;

  // Pure contract/metadata routes (zero migration dependency)
  if (pathname === '/api/extensions/meta' && method === 'GET') {
    return jsonResponse(
      {
        apiVersion: DRAFTWORK_EXTENSION_API_VERSION,
        kinds: EXTENSION_KIND_META,
        permissions: EXTENSION_PERMISSION_SCOPES,
        licenses: ALLOWED_SPDX_LICENSES,
        qualificationTiers: EXTENSION_QUALIFICATION_TIERS,
        trustNote:
          'Declarative registry only. Draftwork never executes arbitrary uploaded extension code inside its core runtime or Workers.',
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/credits/policy' && method === 'GET') {
    return jsonResponse(
      {
        policy: CREDIT_POLICY,
        separationNote:
          'Draftwork Credits are a non-cash internal contribution economy. They never purchase developer reputation or qualification status and are completely separate from real-money freelance orders.',
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/cloud/providers' && method === 'GET') {
    return jsonResponse(
      {
        providers: getCloudProviderRegistry(envMap),
        controlPlaneOnly: true,
        note: 'Draftwork Cloud control-plane metadata stays separate from compute infrastructure. Real containers and desktops require external providers.',
      },
      200,
      request,
      env,
    );
  }

  // Admin-only routes: verify 401 then 403 before 501
  if (pathname.startsWith('/api/credits/admin/')) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator role required.' }, 403, request, env, { noStore: true });
    }
    return migrationPendingResponse(request, env, 'Draftwork Credits admin operations');
  }

  // Protected user mutations & private reads: verify 401 before 501
  if (isCloud && method === 'POST') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    return jsonResponse(
      {
        error: 'No external Linux compute provider (Coder or Apache Guacamole) is configured on this Worker yet.',
        status: 'provider_unconfigured',
      },
      501,
      request,
      env,
      { noStore: true },
    );
  }

  if (
    isCredits ||
    pathname.startsWith('/api/extensions/me/') ||
    method !== 'GET'
  ) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (/^\/api\/extensions\/[^/]+\/qualify$/.test(pathname) && user.platform_role !== 'admin' && user.platform_role !== 'moderator') {
      return jsonResponse({ error: 'Moderator or administrator role required to verify extensions.' }, 403, request, env, {
        noStore: true,
      });
    }
    return migrationPendingResponse(request, env, isCredits ? 'Draftwork Credits' : 'Extensions Registry');
  }

  return migrationPendingResponse(request, env, 'Extensions Registry');
}
