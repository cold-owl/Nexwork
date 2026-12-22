import {
  NYSOR_DIFFICULTY_META,
  NYSOR_DISCUSSION_ROOMS,
  NYSOR_LOBBY_INVARIANTS,
  NYSOR_RANK_TIERS,
  NYSOR_REVIEW_TIER_META,
  NYSOR_SPECIALIZATIONS,
} from '../../src/lib/nysorLobby.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

function migrationPendingResponse(request: Request, env: Env, feature: string, migration = '0015_v8_nysor_lobby.sql'): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration ${migration} (Nysor Ranked Contributor Lobby), which has not been applied to this production database yet.`,
      status: 'migration_pending',
      requiredMigration: migration,
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

/**
 * Cloudflare Worker parity handler for Nysor Ranked Contributor Lobby (/api/nysor/lobby/*).
 * Serves pure metadata directly; enforces 401/403 authentication and access checks
 * BEFORE returning honest 501 migration_pending until 0015/0016 are approved and applied.
 */
export async function handleV8NysorLobbyWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/nysor/lobby')) return null;

  if (pathname === '/api/nysor/lobby/meta' && method === 'GET') {
    return jsonResponse(
      {
        ranks: NYSOR_RANK_TIERS,
        specializations: NYSOR_SPECIALIZATIONS,
        difficulties: NYSOR_DIFFICULTY_META,
        reviewTiers: NYSOR_REVIEW_TIER_META,
        rooms: NYSOR_DISCUSSION_ROOMS,
        invariants: NYSOR_LOBBY_INVARIANTS,
        note:
          'Nysor remains an independent engineering project. Progression ranks organize mentorship and quest responsibility — they never purchase authority, guarantee an opinion is correct, or convert into Credits or automatic Professional Reputation.',
      },
      200,
      request,
      env,
    );
  }

  // Restricted Steward coordination room requires auth and role before 501
  if (pathname === '/api/nysor/lobby/rooms/steward-notes/posts') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (user.platform_role !== 'admin' && user.platform_role !== 'moderator') {
      return jsonResponse(
        { error: 'Steward Coordination requires Principal, Steward, or platform moderator/admin authority.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    return migrationPendingResponse(request, env, 'Steward Coordination room');
  }

  // v9 engineering-sync routes (claims, GitHub re-verify, replies, audit, close)
  const isV9Route =
    /\/(claim|close|verify-github|replies)$/.test(pathname) ||
    pathname === '/api/nysor/lobby/audit' ||
    pathname === '/api/nysor/lobby/repo-snapshot';

  // Protected reads & all mutations enforce 401 before 501
  if (pathname === '/api/nysor/lobby/me' || method !== 'GET') {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    return migrationPendingResponse(
      request,
      env,
      'Nysor Ranked Contributor Lobby',
      isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
    );
  }

  return migrationPendingResponse(
    request,
    env,
    'Nysor Ranked Contributor Lobby',
    isV9Route ? '0016_v9_nysor_engineering_sync.sql' : '0015_v8_nysor_lobby.sql',
  );
}
