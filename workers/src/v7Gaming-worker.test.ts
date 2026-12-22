import assert from 'node:assert/strict';
import test from 'node:test';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import type { Env } from './types.ts';

const dummyEnv = { ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

test('Worker v7 Gaming parity serves metadata and enforces 401/403 before 501 migration_pending', async () => {
  const req = (path: string, method = 'GET') => new Request(`https://api.example.com${path}`, { method });
  const unauth = async () => ({
    user: null,
    response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
  });
  const regularUser = async () => ({
    user: { id: 'u1', platform_role: 'user' } as never,
    response: null,
  });
  const moderatorUser = async () => ({
    user: { id: 'm1', platform_role: 'moderator' } as never,
    response: null,
  });

  // Public pure contract metadata succeeds without DB
  const meta = await handleV7GamingWorkerRoute(req('/api/gaming/meta'), dummyEnv, '/api/gaming/meta', 'GET', unauth);
  assert.equal(meta?.status, 200);

  // Unauthenticated callers get 401 (never 501 leak)
  assert.equal((await handleV7GamingWorkerRoute(req('/api/gaming/me'), dummyEnv, '/api/gaming/me', 'GET', unauth))?.status, 401);
  assert.equal(
    (await handleV7GamingWorkerRoute(req('/api/gaming/missions/x/submissions', 'POST'), dummyEnv, '/api/gaming/missions/x/submissions', 'POST', unauth))?.status,
    401,
  );
  assert.equal(
    (await handleV7GamingWorkerRoute(req('/api/gaming/submissions/s1/review', 'POST'), dummyEnv, '/api/gaming/submissions/s1/review', 'POST', unauth))?.status,
    401,
  );

  // Regular user gets 403 on moderator review endpoint
  assert.equal(
    (await handleV7GamingWorkerRoute(req('/api/gaming/submissions/s1/review', 'POST'), dummyEnv, '/api/gaming/submissions/s1/review', 'POST', regularUser))?.status,
    403,
  );

  // Authorized calls return honest 501 migration_pending until 0014 is applied
  const modReview = await handleV7GamingWorkerRoute(
    req('/api/gaming/submissions/s1/review', 'POST'),
    dummyEnv,
    '/api/gaming/submissions/s1/review',
    'POST',
    moderatorUser,
  );
  assert.equal(modReview?.status, 501);
  const body = (await modReview?.json()) as { status: string; requiredMigration: string };
  assert.equal(body.status, 'migration_pending');
  assert.equal(body.requiredMigration, '0014_v7_draftwork_gaming.sql');

  const missions501 = await handleV7GamingWorkerRoute(req('/api/gaming/missions'), dummyEnv, '/api/gaming/missions', 'GET', unauth);
  assert.equal(missions501?.status, 501);
});
