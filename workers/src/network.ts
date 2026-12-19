import {
  CHANNEL_CATEGORIES,
  EVENT_TYPES,
  NETWORKING_GOALS,
  NETWORKING_MODES,
  PERSONAL_INTEREST_OPTIONS,
  SPACE_TYPES,
  TECHNICAL_INTEREST_OPTIONS,
  getRealtimeVoiceStatus,
  parseNaturalLanguageInterests,
} from '../../src/lib/ecoNetwork.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration 0012 (Draftwork Network), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: '0012_v5_draftwork_network.sql',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

/**
 * Cloudflare Worker parity handler for Draftwork Network (/api/network/*).
 * Enforces 401/403 authentication and role checks BEFORE returning 501 migration_pending
 * so unauthenticated callers never bypass auth gates while production D1 remains on 0001-0004.
 */
export async function handleNetworkWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/network')) return null;
  const envMap = env as unknown as Record<string, string | undefined>;

  if (pathname === '/api/network/meta' && method === 'GET') {
    return jsonResponse(
      {
        technicalInterests: TECHNICAL_INTEREST_OPTIONS,
        personalInterests: PERSONAL_INTEREST_OPTIONS,
        goals: NETWORKING_GOALS,
        modes: NETWORKING_MODES,
        spaceTypes: SPACE_TYPES,
        channelCategories: CHANNEL_CATEGORIES,
        eventTypes: EVENT_TYPES,
        realtimeVoice: getRealtimeVoiceStatus(envMap),
        storageAttachmentsConfigured: false,
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/network/voice/status' && method === 'GET') {
    return jsonResponse(
      getRealtimeVoiceStatus(envMap),
      200,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/network/parse-interests' && method === 'POST') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    try {
      const body = (await request.json()) as { text?: string };
      const text = typeof body?.text === 'string' ? body.text.slice(0, 1500) : '';
      return jsonResponse(parseNaturalLanguageInterests(text), 200, request, env, { noStore: true });
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400, request, env, { noStore: true });
    }
  }

  if (pathname.startsWith('/api/network/admin/')) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (user.platform_role !== 'admin' && user.platform_role !== 'moderator') {
      return jsonResponse({ error: 'Moderator or admin role required.' }, 403, request, env, { noStore: true });
    }
    return migrationPendingResponse(request, env, 'Network moderation');
  }

  if (
    (pathname === '/api/network/spaces' && method === 'GET') ||
    (pathname === '/api/network/events' && method === 'GET') ||
    (/^\/api\/network\/spaces\/[^/]+$/.test(pathname) && method === 'GET') ||
    (/^\/api\/network\/profiles\/[^/]+$/.test(pathname) && method === 'GET')
  ) {
    return migrationPendingResponse(request, env, 'Draftwork Network');
  }

  const { user, response } = await requireAuth();
  if (response || !user) return response!;

  return migrationPendingResponse(request, env, 'Draftwork Network');
}
