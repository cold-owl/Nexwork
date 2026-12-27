import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import { PreviewStore } from './store.ts';
import { registerEmailRoutes } from './emailRoutes.ts';

test('PreviewStore hashes passwords asynchronously with versioned scrypt and migrates legacy hashes on login', async () => {
  const store = new PreviewStore();

  // Concurrent registrations run cleanly with async scrypt
  const registrations = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      store.registerUser({
        displayName: `User ${i}`,
        username: `async_user_${i}`,
        email: `async${i}@example.test`,
        password: `StrongPass_${i}!`,
        skills: ['Security'],
      }),
    ),
  );
  for (const reg of registrations) {
    assert.ok(!('error' in reg));
    const stored = store.findUserById(reg.user.id);
    assert.ok(stored?.passwordHash?.startsWith('scrypt$N=16384,r=8,p=1$'));
  }

  // Simulate legacy `<salt>:<hex>` hash and verify transparent upgrade on login
  const legacyTarget = registrations[0];
  assert.ok(!('error' in legacyTarget));
  const storedUser = store.findUserById(legacyTarget.user.id)!;
  const legacySalt = crypto.randomBytes(16).toString('hex');
  const legacyHex = crypto.scryptSync('LegacyPassword99!', legacySalt, 64).toString('hex');
  storedUser.passwordHash = `${legacySalt}:${legacyHex}`;
  assert.equal(store.needsPasswordRehash(storedUser.passwordHash), true);

  // Wrong password fails without modifying hash
  assert.equal(await store.authenticateUser('async0@example.test', 'WrongPass!'), null);
  assert.equal(storedUser.passwordHash, `${legacySalt}:${legacyHex}`);

  // Correct password succeeds and transparently upgrades hash to versioned scrypt
  const authed = await store.authenticateUser('async0@example.test', 'LegacyPassword99!');
  assert.ok(authed);
  assert.ok(storedUser.passwordHash.startsWith('scrypt$N=16384,r=8,p=1$'));
  assert.equal(store.needsPasswordRehash(storedUser.passwordHash), false);
});

test('emailRoutes never evicts active unexpired tokens, hides account existence, and enforces single-use atomic resets', async () => {
  const savedProvider = process.env.EMAIL_PROVIDER;
  const savedResendKey = process.env.RESEND_API_KEY;
  const savedFrom = process.env.EMAIL_FROM;
  const savedUrl = process.env.APP_PUBLIC_URL;
  process.env.EMAIL_PROVIDER = 'resend';
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.EMAIL_FROM = 'security@draftwork.test';
  process.env.APP_PUBLIC_URL = 'https://draftwork.test';

  const sentTokens: Record<string, string> = {};
  let fakeNow = 1_700_000_000_000;

  try {
    const store = new PreviewStore();
    const alice = await store.registerUser({
      displayName: 'Alice',
      username: 'alice_reset',
      email: 'alice@example.test',
      password: 'AlicePassword1!',
      skills: ['Testing'],
    });
    const bob = await store.registerUser({
      displayName: 'Bob',
      username: 'bob_reset',
      email: 'bob@example.test',
      password: 'BobPassword1!',
      skills: ['Testing'],
    });
    assert.ok(!('error' in alice) && !('error' in bob));

    const app = express();
    app.use(express.json());
    registerEmailRoutes(app, store, () => null, {
      maxTokens: 1,
      nowMs: () => fakeNow,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string[]; text?: string; html?: string };
        const to = Array.isArray(body.to) ? body.to[0] : '';
        const match = String(body.text ?? body.html ?? '').match(/token=([A-Za-z0-9_-]+)/);
        if (to && match?.[1]) sentTokens[to] = match[1];
        return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
      },
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const post = async (route: string, body: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${port}${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };

    try {
      // Unknown account returns identical 200 non-enumerating message as existing account
      const unknownRes = await post('/api/auth/forgot-password', { email: 'missing@example.test' });
      const aliceRes = await post('/api/auth/forgot-password', { email: 'alice@example.test' });
      assert.equal(unknownRes.status, 200);
      assert.equal(aliceRes.status, 200);
      assert.equal(unknownRes.json.message, aliceRes.json.message);
      assert.ok(sentTokens['alice@example.test']);

      // Token store capacity reached (maxTokens=1): Bob's request must return 503 and NOT evict Alice's valid token!
      const bobFull = await post('/api/auth/forgot-password', { email: 'bob@example.test' });
      assert.equal(bobFull.status, 503);

      // Concurrent replay of Alice's valid token: exactly one succeeds
      const [use1, use2] = await Promise.all([
        post('/api/auth/reset-password', { token: sentTokens['alice@example.test'], newPassword: 'AliceNewPassword9!' }),
        post('/api/auth/reset-password', { token: sentTokens['alice@example.test'], newPassword: 'AliceOtherPassword9!' }),
      ]);
      const statuses = [use1.status, use2.status].sort();
      assert.deepEqual(statuses, [200, 400]);

      // Once Alice's token is used, Bob can now receive a token without eviction
      const bobRetry = await post('/api/auth/forgot-password', { email: 'bob@example.test' });
      assert.equal(bobRetry.status, 200);
      assert.ok(sentTokens['bob@example.test']);

      // Expired token is rejected
      fakeNow += 2 * 60 * 60 * 1000;
      const expiredRes = await post('/api/auth/reset-password', {
        token: sentTokens['bob@example.test'],
        newPassword: 'BobNewPassword9!',
      });
      assert.equal(expiredRes.status, 400);
    } finally {
      server.close();
    }
  } finally {
    if (savedProvider === undefined) delete process.env.EMAIL_PROVIDER; else process.env.EMAIL_PROVIDER = savedProvider;
    if (savedResendKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = savedResendKey;
    if (savedFrom === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = savedFrom;
    if (savedUrl === undefined) delete process.env.APP_PUBLIC_URL; else process.env.APP_PUBLIC_URL = savedUrl;
  }
});
