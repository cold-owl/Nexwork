import assert from 'node:assert/strict';
import test from 'node:test';
import { handleV8NysorLobbyWorkerRoute } from './v8NysorLobby.ts';
import type { Env } from './types.ts';

const dummyEnv = { ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

test('Worker v8 Nysor Lobby parity serves metadata and enforces 401/403 before 501 migration_pending', async () => {
  const req = (path: string, method = 'GET') => new Request(`https://api.example.com${path}`, { method });
  const unauth = async () => ({
    user: null,
    response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
  });
  const regularUser = async () => ({
    user: { id: 'u1', platform_role: 'user' } as never,
    response: null,
  });
  const modUser = async () => ({
    user: { id: 'm1', platform_role: 'moderator' } as never,
    response: null,
  });

  // Public pure contract metadata succeeds without DB
  const meta = await handleV8NysorLobbyWorkerRoute(req('/api/nysor/lobby/meta'), dummyEnv, '/api/nysor/lobby/meta', 'GET', unauth);
  assert.equal(meta?.status, 200);

  // Unauthenticated callers get 401 (never 501 leak)
  assert.equal((await handleV8NysorLobbyWorkerRoute(req('/api/nysor/lobby/me'), dummyEnv, '/api/nysor/lobby/me', 'GET', unauth))?.status, 401);
  assert.equal((await handleV8NysorLobbyWorkerRoute(req('/api/nysor/lobby/quests', 'POST'), dummyEnv, '/api/nysor/lobby/quests', 'POST', unauth))?.status, 401);
  assert.equal(
    (await handleV8NysorLobbyWorkerRoute(req('/api/nysor/lobby/rooms/steward-notes/posts'), dummyEnv, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', unauth))?.status,
    401,
  );

  // Regular user gets 403 on restricted Steward Coordination room
  assert.equal(
    (await handleV8NysorLobbyWorkerRoute(req('/api/nysor/lobby/rooms/steward-notes/posts'), dummyEnv, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', regularUser))?.status,
    403,
  );

  // Authorized calls return honest 501 migration_pending for 0015
  const steward501 = await handleV8NysorLobbyWorkerRoute(
    req('/api/nysor/lobby/rooms/steward-notes/posts'),
    dummyEnv,
    '/api/nysor/lobby/rooms/steward-notes/posts',
    'GET',
    modUser,
  );
  assert.equal(steward501?.status, 501);
  const body = (await steward501?.json()) as { status: string; requiredMigration: string };
  assert.equal(body.status, 'migration_pending');
  assert.equal(body.requiredMigration, '0015_v8_nysor_lobby.sql');
});
