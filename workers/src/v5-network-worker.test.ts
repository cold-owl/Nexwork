import assert from 'node:assert/strict';
import test from 'node:test';
import { handleNetworkWorkerRoute } from './network.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

const mockEnv = { ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

const unauth = async () => ({
  user: null,
  response: new Response(JSON.stringify({ error: 'Authentication required.' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  }),
});

const makeUser = (role: 'user' | 'admin') => ({
  id: role === 'admin' ? 'a1' : 'u1',
  username: role === 'admin' ? 'worker-admin' : 'worker-user',
  display_name: role === 'admin' ? 'Worker Admin' : 'Worker User',
  email: role === 'admin' ? 'a1@example.com' : 'u1@example.com',
  platform_role: role,
  is_demo: 0,
}) as unknown as UserRow;

const normalUser = async () => ({ user: makeUser('user'), response: null });
const adminUser = async () => ({ user: makeUser('admin'), response: null });

test('Worker /api/network/meta returns taxonomy and honest unconfigured voice status', async () => {
  const req = new Request('http://localhost:3000/api/network/meta');
  const res = await handleNetworkWorkerRoute(req, mockEnv, '/api/network/meta', 'GET', unauth);
  assert.ok(res);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { realtimeVoice: { status: string }; goals: unknown[] };
  assert.equal(body.realtimeVoice.status, 'unconfigured');
  assert.ok(body.goals.length >= 10);
});

test('Worker /api/network/* enforces auth and reports the D1 implementation gap accurately', async () => {
  const unauthRes = await handleNetworkWorkerRoute(
    new Request('http://localhost:3000/api/network/connections'),
    mockEnv,
    '/api/network/connections',
    'GET',
    unauth,
  );
  assert.equal(unauthRes?.status, 401);

  const nonAdminRes = await handleNetworkWorkerRoute(
    new Request('http://localhost:3000/api/network/admin/reports'),
    mockEnv,
    '/api/network/admin/reports',
    'GET',
    normalUser,
  );
  assert.equal(nonAdminRes?.status, 403);

  const adminRes = await handleNetworkWorkerRoute(
    new Request('http://localhost:3000/api/network/admin/reports'),
    mockEnv,
    '/api/network/admin/reports',
    'GET',
    adminUser,
  );
  assert.equal(adminRes?.status, 503);
  const data = (await adminRes?.json()) as { status: string; error: string };
  assert.equal(data.status, 'feature_unavailable');
  assert.match(data.error, /D1 schema exists/i);
  assert.doesNotMatch(data.error, /migration 0012/i);
});
