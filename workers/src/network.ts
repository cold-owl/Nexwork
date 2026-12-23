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

function networkUnavailableResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} is not available in the Cloudflare Worker API yet. The D1 schema exists, but its persistent route implementation is not complete.`,
      status: 'feature_unavailable',
    },
    503,
    request,
    env,
    { noStore: true },
  );
}

/**
 * Cloudflare Worker parity handler for Draftwork Network (/api/network/*).
 * The Express preview routes use process-local in-memory collections and are not a safe
 * production substitute. Until the D1-backed Worker implementation is complete, return an
 * explicit feature_unavailable response rather than falsely claiming migration 0012 is missing.
 * Authentication and moderator/admin checks remain enforced before protected responses.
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
    return networkUnavailableResponse(request, env, 'Network moderation');
  }

  if (
    (pathname === '/api/network/spaces' && method === 'GET') ||
    (pathname === '/api/network/events' && method === 'GET') ||
    (/^\/api\/network\/spaces\/[^/]+$/.test(pathname) && method === 'GET') ||
    (/^\/api\/network\/profiles\/[^/]+$/.test(pathname) && method === 'GET')
  ) {
    return networkUnavailableResponse(request, env, 'Draftwork Network');
  }

  const { user, response } = await requireAuth();
  if (response || !user) return response!;

  return networkUnavailableResponse(request, env, 'Draftwork Network');
}
