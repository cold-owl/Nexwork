/**
 * Thin dispatcher for the Draftwork Ecosystem Worker routes (migration 0021_draftwork_ecosystem.sql).
 * Strictly additive: returns null for routes not owned here.
 */
import { handleChallengeRoutes } from './ecosystemChallenges.ts';
import { handleGuildsAndCollabRoutes } from './ecosystemGuildsCollab.ts';
import { handleEcosystemHubRoutes } from './ecosystemHub.ts';
import type { OptionalUserFn, RequireAuthFn } from './ecosystemShared.ts';
import type { Env } from './types.ts';

export async function handleEcosystemWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser: OptionalUserFn,
): Promise<Response | null> {
  const challengeRes = await handleChallengeRoutes(request, env, pathname, method, requireAuth, getOptionalUser);
  if (challengeRes) return challengeRes;

  const guildCollabRes = await handleGuildsAndCollabRoutes(request, env, pathname, method, requireAuth, getOptionalUser);
  if (guildCollabRes) return guildCollabRes;

  const hubRes = await handleEcosystemHubRoutes(request, env, pathname, method, requireAuth, getOptionalUser);
  if (hubRes) return hubRes;

  return null;
}
