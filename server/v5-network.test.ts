import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { PreviewStore } from './store.ts';
import { registerNetworkRoutes } from './networkStore.ts';
import { canInitiateDirectMessage, parseNaturalLanguageInterests } from '../src/lib/ecoNetwork.ts';

function startTestApp() {
  const app = express();
  app.use(express.json());
  const store = new PreviewStore();
  const requireAuth = (req: express.Request, res: express.Response) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    const user = store.resolveSession(token);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return user;
  };
  registerNetworkRoutes(app, store, requireAuth);
  return { app, store };
}

test('natural-language parser extracts editable interests without sensitive trait inference', () => {
  const res = parseNaturalLanguageInterests(
    "I'm experimenting with ESP32, embedded AI, custom robotics and Linux kernel development. Looking for open-source collaborators.",
  );
  assert.ok(res.technicalInterests.includes('ESP32'));
  assert.ok(res.technicalInterests.includes('Robotics'));
  assert.ok(res.technicalInterests.includes('Linux'));
  assert.ok(res.suggestedGoals.includes('project_collaborators'));
  assert.ok(res.suggestedGoals.includes('open_source'));
  assert.equal(res.engineeringHints.domainLean, 'hardware');
});

test('minor safety guardrail blocks unsolicited adult-to-minor direct messages', () => {
  const blocked = canInitiateDirectMessage({
    senderId: 'adult-1',
    recipientId: 'minor-1',
    senderAgeTier: 'adult',
    recipientAgeTier: 'minor',
    recipientAllowMessagesFrom: 'everyone',
    isConnected: false,
    isBlocked: false,
    shareVerifiedCommunity: true,
  });
  assert.equal(blocked.allowed, false);
  const allowed = canInitiateDirectMessage({
    senderId: 'adult-1',
    recipientId: 'minor-1',
    senderAgeTier: 'adult',
    recipientAgeTier: 'minor',
    recipientAllowMessagesFrom: 'connections',
    isConnected: true,
    isBlocked: false,
    shareVerifiedCommunity: true,
  });
  assert.equal(allowed.allowed, true);
});

test('full multi-account Draftwork Network lifecycle (matching, connections, DMs, Spaces, events, moderation)', async () => {
  const { app, store } = startTestApp();
  const server = app.listen(0);
  const addr = server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  const reqJson = async (method: string, path: string, token?: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  try {
    // Voice status is honest and unconfigured
    const voice = await reqJson('GET', '/api/network/voice/status');
    assert.equal(voice.status, 200);
    assert.equal(voice.data.status, 'unconfigured');

    // Create 3 distinct accounts (2 adults + 1 minor)
    const regA = await store.registerUser({ username: 'net-alice', displayName: 'Alice Hardware', email: 'alice-net@example.com', password: 'Password123!', skills: ['ESP32', 'Rust'] });
    const regB = await store.registerUser({ username: 'net-bob', displayName: 'Bob Robotics', email: 'bob-net@example.com', password: 'Password123!', skills: ['CAD & mechanical design', 'Robotics'] });
    const regM = await store.registerUser({ username: 'net-young', displayName: 'Young Dev', email: 'young-net@example.com', password: 'Password123!', skills: ['Python'] });
    const tokA = 'user' in regA ? regA.token : '';
    const tokB = 'user' in regB ? regB.token : '';
    const tokM = 'user' in regM ? regM.token : '';
    assert.ok(tokA && tokB && tokM);

    // Update profiles for complementary matching (Alice: ESP32/Embedded, Bob: CAD/Robotics)
    await reqJson('PUT', '/api/network/profile/me', tokA, {
      technicalInterests: ['ESP32', 'Embedded systems', 'Rust'],
      personalInterests: ['DIY projects', 'Space exploration'],
      networkingGoals: ['project_collaborators', 'open_source'],
      allowMessagesFrom: 'connections',
      ageTier: 'adult',
    });
    await reqJson('PUT', '/api/network/profile/me', tokB, {
      technicalInterests: ['CAD & mechanical design', 'Robotics', 'DIY'],
      personalInterests: ['DIY projects', 'Photography'],
      networkingGoals: ['project_collaborators', 'open_source'],
      allowMessagesFrom: 'connections',
      ageTier: 'adult',
    });
    // Minor attempts to set allowMessagesFrom = 'everyone' -> coerced safely to 'connections'
    const minorProf = await reqJson('PUT', '/api/network/profile/me', tokM, {
      ageTier: 'minor',
      allowMessagesFrom: 'everyone',
      technicalInterests: ['Python'],
    });
    assert.equal(minorProf.status, 200);
    assert.equal(minorProf.data.profile.allowMessagesFrom, 'connections');

    // Discover complementary match returns explanation + separate dimensions
    const disc = await reqJson('GET', '/api/network/discover?mode=complementary', tokA);
    assert.equal(disc.status, 200);
    const bobEntry = disc.data.people.find((p: { user: { username: string } }) => p.user.username === 'net-bob');
    assert.ok(bobEntry);
    assert.ok(bobEntry.match.dimensions.skillComplementarity > 0);
    assert.ok(bobEntry.match.reasons.length > 0);
    assert.ok(bobEntry.match.icebreakers.length > 0);

    // Unsolicited DM from adult A -> minor M is blocked (403)
    const minorDm = await reqJson('POST', '/api/network/conversations', tokA, {
      kind: 'direct',
      participantUsernames: ['net-young'],
    });
    assert.equal(minorDm.status, 403);

    // Unsolicited DM from A -> B before connecting is blocked (403)
    const preConnDm = await reqJson('POST', '/api/network/conversations', tokA, {
      kind: 'direct',
      participantUsernames: ['net-bob'],
    });
    assert.equal(preConnDm.status, 403);

    // Connection request A -> B, then accept
    const connReq = await reqJson('POST', '/api/network/connections/request', tokA, {
      username: 'net-bob',
      introMessage: 'Would love to pair ESP32 firmware with your CAD chassis!',
    });
    assert.equal(connReq.status, 201);
    const connId = connReq.data.connection.id;
    const accept = await reqJson('POST', `/api/network/connections/${connId}/respond`, tokB, { action: 'accept' });
    assert.equal(accept.status, 200);
    assert.equal(accept.data.connection.status, 'accepted');

    // Now DM works with message deduplication
    const conv = await reqJson('POST', '/api/network/conversations', tokA, {
      kind: 'direct',
      participantUsernames: ['net-bob'],
    });
    assert.equal(conv.status, 201);
    const convId = conv.data.conversation.id;

    const m1 = await reqJson('POST', `/api/network/conversations/${convId}/messages`, tokA, {
      body: 'Hey Bob, here is the telemetry pinout!',
      clientMessageId: 'dedupe-key-1',
    });
    assert.equal(m1.status, 201);
    const mDup = await reqJson('POST', `/api/network/conversations/${convId}/messages`, tokA, {
      body: 'Hey Bob, duplicate send!',
      clientMessageId: 'dedupe-key-1',
    });
    assert.equal(mDup.status, 200);
    assert.equal(mDup.data.deduplicated, true);

    // Non-participant minor cannot read A–B conversation
    const outsiderRead = await reqJson('GET', `/api/network/conversations/${convId}/messages`, tokM);
    assert.equal(outsiderRead.status, 403);

    // Space creation, join, channel post, and thread reply
    const sp = await reqJson('POST', '/api/network/spaces', tokA, {
      name: 'Rover Telemetry Builders',
      description: 'Field testing ESP32 rovers',
      spaceType: 'hobby',
      tags: ['Robotics', 'ESP32'],
    });
    assert.equal(sp.status, 201);
    const slug = sp.data.space.slug;
    const detail = await reqJson('GET', `/api/network/spaces/${slug}`, tokA);
    const generalId = detail.data.channels[0].id;

    // Bob joins Space & posts + replies in thread
    const join = await reqJson('POST', `/api/network/spaces/${slug}/join`, tokB, {});
    assert.equal(join.status, 201);
    const rootMsg = await reqJson('POST', `/api/network/channels/${generalId}/messages`, tokB, { body: 'Testing wheel encoders!' });
    assert.equal(rootMsg.status, 201);
    const reply = await reqJson('POST', `/api/network/channels/${generalId}/messages`, tokA, {
      body: 'Check timer overflow on ISR.',
      threadRootId: rootMsg.data.message.id,
    });
    assert.equal(reply.status, 201);

    // Event creation blocks unsafe javascript: URL, allows valid https
    const badEv = await reqJson('POST', '/api/network/events', tokA, {
      title: 'Unsafe Event',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      meetingUrl: 'javascript:alert(1)',
    });
    assert.equal(badEv.status, 400);
    const goodEv = await reqJson('POST', '/api/network/events', tokA, {
      title: 'Weekend Rover Sprint',
      eventType: 'robotics_session',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      tags: ['Robotics'],
    });
    assert.equal(goodEv.status, 201);
    const rsvp = await reqJson('POST', `/api/network/events/${goodEv.data.event.id}/register`, tokB, { status: 'going' });
    assert.equal(rsvp.status, 200);

    // Report creation & admin protection
    const rep = await reqJson('POST', '/api/network/reports', tokB, {
      targetType: 'channel_message',
      targetId: rootMsg.data.message.id,
      reason: 'Test report',
    });
    assert.equal(rep.status, 201);
    const userReadReports = await reqJson('GET', '/api/network/admin/reports', tokB);
    assert.equal(userReadReports.status, 403);
  } finally {
    server.close();
  }
});
