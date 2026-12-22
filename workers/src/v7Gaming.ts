import {
  GAMING_SEPARATION_INVARIANTS,
  MISSION_DIFFICULTY_META,
  MISSION_TRACK_META,
} from '../../src/lib/ecoGaming.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration 0014 (Draftwork Gaming), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: '0014_v7_draftwork_gaming.sql',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

/**
 * Cloudflare Worker parity handler for Draftwork Gaming (/api/gaming/*).
 * Serves pure metadata directly; enforces 401/403 authentication and role checks
 * BEFORE returning honest 501 migration_pending until 0014 is approved and applied.
 */
export async function handleV7GamingWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/gaming')) return null;

  // Pure contract metadata (no DB or migration required)
  if (pathname === '/api/gaming/meta' && method === 'GET') {
    return jsonResponse(
      {
        tracks: MISSION_TRACK_META,
        difficulties: MISSION_DIFFICULTY_META,
        invariants: GAMING_SEPARATION_INVARIANTS,
        separationNote:
          'Gaming Points (GP) track mission progression, levels, and contextual leaderboards only. GP is never redeemable as cash, never converts to Draftwork Credits, cannot be purchased, and never modifies Professional Reputation or platform-wide Achievements.',
        nysorNote:
          'Nysor missions link externally to cold-owl/project-nysor. Draftwork Gaming does not execute Nysor runtimes or perform live GitHub sync in this environment.',
      },
      200,
      request,
      env,
    );
  }

  // Review endpoint: verify 401 then 403 before 501
  if (/^\/api\/gaming\/submissions\/[^/]+\/review$/.test(pathname) && method === 'POST') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (user.platform_role !== 'moderator' && user.platform_role !== 'admin') {
      return jsonResponse(
        { error: 'Only moderators or administrators can verify mission submissions and award Gaming Points.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    return migrationPendingResponse(request, env, 'Draftwork Gaming mission review');
  }

  // Protected reads & mutations: verify 401 before 501
  if (pathname === '/api/gaming/me' || method !== 'GET') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    return migrationPendingResponse(request, env, 'Draftwork Gaming');
  }

  // Public reads (missions, leaderboards) return honest migration_pending
  return migrationPendingResponse(request, env, 'Draftwork Gaming');
}
