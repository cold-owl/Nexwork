import assert from 'node:assert/strict';
import test from 'node:test';
import { handleV6WorkerRoute } from './v6.ts';
import type { Env } from './types.ts';

const dummyEnv = { ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

test('Worker v6 serves extensions & cloud routes, enforces 401/403 before 501, and no longer handles /api/credits/*', async () => {
  const req = (path: string, method = 'GET') => new Request(`https://api.example.com${path}`, { method });
  const unauth = async () => ({
    user: null,
    response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
  });
  const regularUser = async () => ({
    user: { id: 'u1', platform_role: 'user' } as never,
    response: null,
  });

  // Legacy /api/credits/* routes return null (permanently removed)
  assert.equal(await handleV6WorkerRoute(req('/api/credits/policy'), dummyEnv, '/api/credits/policy', 'GET', unauth), null);
  assert.equal(await handleV6WorkerRoute(req('/api/credits/ledger'), dummyEnv, '/api/credits/ledger', 'GET', regularUser), null);
  assert.equal(await handleV6WorkerRoute(req('/api/credits/admin/grant', 'POST'), dummyEnv, '/api/credits/admin/grant', 'POST', regularUser), null);

  // Public pure contract endpoints succeed without DB
  const meta = await handleV6WorkerRoute(req('/api/extensions/meta'), dummyEnv, '/api/extensions/meta', 'GET', unauth);
  assert.equal(meta?.status, 200);

  const providers = await handleV6WorkerRoute(req('/api/cloud/providers'), dummyEnv, '/api/cloud/providers', 'GET', unauth);
  assert.equal(providers?.status, 200);

  // Unauthenticated callers get 401 (never 501 leak)
  assert.equal((await handleV6WorkerRoute(req('/api/extensions', 'POST'), dummyEnv, '/api/extensions', 'POST', unauth))?.status, 401);
  assert.equal((await handleV6WorkerRoute(req('/api/cloud/workspaces', 'POST'), dummyEnv, '/api/cloud/workspaces', 'POST', unauth))?.status, 401);

  // Regular user gets 403 on extension qualification
  assert.equal((await handleV6WorkerRoute(req('/api/extensions/foo/qualify', 'POST'), dummyEnv, '/api/extensions/foo/qualify', 'POST', regularUser))?.status, 403);

  // Authorized user gets honest 501 provider_unconfigured on cloud
  const cloud501 = await handleV6WorkerRoute(req('/api/cloud/workspaces', 'POST'), dummyEnv, '/api/cloud/workspaces', 'POST', regularUser);
  assert.equal(cloud501?.status, 501);
});
