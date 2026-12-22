import assert from 'node:assert/strict';
import test from 'node:test';
import { handleV6WorkerRoute } from './v6.ts';
import type { Env } from './types.ts';

const dummyEnv = { ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

test('Worker v6 parity serves metadata routes and enforces 401/403 before 501 migration_pending', async () => {
  const req = (path: string, method = 'GET') => new Request(`https://api.example.com${path}`, { method });
  const unauth = async () => ({
    user: null,
    response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
  });
  const regularUser = async () => ({
    user: { id: 'u1', platform_role: 'user' } as never,
    response: null,
  });

  // Public pure contract endpoints succeed without DB
  const meta = await handleV6WorkerRoute(req('/api/extensions/meta'), dummyEnv, '/api/extensions/meta', 'GET', unauth);
  assert.equal(meta?.status, 200);

  const policy = await handleV6WorkerRoute(req('/api/credits/policy'), dummyEnv, '/api/credits/policy', 'GET', unauth);
  assert.equal(policy?.status, 200);

  const providers = await handleV6WorkerRoute(req('/api/cloud/providers'), dummyEnv, '/api/cloud/providers', 'GET', unauth);
  assert.equal(providers?.status, 200);

  // Unauthenticated callers get 401 (never 501 leak)
  assert.equal((await handleV6WorkerRoute(req('/api/credits/ledger'), dummyEnv, '/api/credits/ledger', 'GET', unauth))?.status, 401);
  assert.equal((await handleV6WorkerRoute(req('/api/extensions', 'POST'), dummyEnv, '/api/extensions', 'POST', unauth))?.status, 401);
  assert.equal((await handleV6WorkerRoute(req('/api/cloud/workspaces', 'POST'), dummyEnv, '/api/cloud/workspaces', 'POST', unauth))?.status, 401);

  // Regular user gets 403 on admin credit grant and extension qualification
  assert.equal((await handleV6WorkerRoute(req('/api/credits/admin/grant', 'POST'), dummyEnv, '/api/credits/admin/grant', 'POST', regularUser))?.status, 403);
  assert.equal((await handleV6WorkerRoute(req('/api/extensions/foo/qualify', 'POST'), dummyEnv, '/api/extensions/foo/qualify', 'POST', regularUser))?.status, 403);

  // Authorized user gets honest 501 migration_pending on DB-backed routes and 501 provider_unconfigured on cloud
  const ledger501 = await handleV6WorkerRoute(req('/api/credits/ledger'), dummyEnv, '/api/credits/ledger', 'GET', regularUser);
  assert.equal(ledger501?.status, 501);
  const cloud501 = await handleV6WorkerRoute(req('/api/cloud/workspaces', 'POST'), dummyEnv, '/api/cloud/workspaces', 'POST', regularUser);
  assert.equal(cloud501?.status, 501);
});
