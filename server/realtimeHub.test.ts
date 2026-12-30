import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { PreviewStore } from './store.ts';
import { attachNocturneRealtimeHub } from './realtimeHub.ts';
import {
  CHAT_RATE_LIMIT_MS,
  MAX_CONNECTIONS_PER_USER,
  NOCTURNE_WS_PATH,
  SESSION_RECHECK_INTERVAL_MS,
  type ServerRealtimeMessage,
} from '../src/lib/nocturneRealtime.ts';

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      resolve(addr.port);
    });
  });
}

function attemptWs(url: string, headers: Record<string, string>): Promise<{ status: number; ws?: WebSocket; firstMessages?: ServerRealtimeMessage[] }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    const messages: ServerRealtimeMessage[] = [];
    let settled = false;
    ws.on('unexpected-response', (_req, res) => {
      settled = true;
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    });
    ws.on('message', (buf) => {
      messages.push(JSON.parse(String(buf)) as ServerRealtimeMessage);
    });
    ws.on('open', () => {
      if (settled) return;
      settled = true;
      setTimeout(() => resolve({ status: 101, ws, firstMessages: messages }), 25);
    });
    ws.on('error', () => {
      if (!settled) {
        settled = true;
        resolve({ status: 0 });
      }
    });
  });
}

describe('Express Preview Realtime Hub Parity & Security (Phase 4)', () => {
  it('enforces ticket-only WS auth, exact Origin allowlist, replay rejection, and connection cap', async () => {
    const store = new PreviewStore();
    const server = http.createServer();
    let nowMs = Date.now();
    const hub = attachNocturneRealtimeHub(server, store, 'draftwork_session', { now: () => nowMs });
    const port = await listen(server);
    const origin = `http://127.0.0.1:${port}`;
    const host = `127.0.0.1:${port}`;

    try {
      const reg = await store.registerUser({
        displayName: 'Alice Preview',
        username: 'aliceprev',
        email: 'aliceprev@example.com',
        password: 'StrongPassword123!',
        skills: ['TypeScript'],
      });
      assert.ok('token' in reg);
      const user = store.resolveSession(reg.token);
      assert.ok(user);

      // Origin rejection on ticket issuance
      assert.equal(hub.issueTicket(user, reg.token, 'https://evil.example', host).ok, false);
      assert.equal(hub.issueTicket(user, reg.token, 'null', host).ok, false);

      // Raw ?token= query param forbidden on WS upgrade
      const tokenAttempt = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?token=${encodeURIComponent(reg.token)}`, { Origin: origin });
      assert.equal(tokenAttempt.status, 401);

      // Valid ticket issued
      const ticketRes = hub.issueTicket(user, reg.token, origin, host);
      assert.equal(ticketRes.ok, true);
      if (!ticketRes.ok) return;

      // Cross-origin upgrade rejected even with valid ticket
      const badOriginAttempt = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(ticketRes.payload.ticket)}`, {
        Origin: 'https://evil.example',
      });
      assert.equal(badOriginAttempt.status, 403);

      // First valid upgrade succeeds
      const ok = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(ticketRes.payload.ticket)}`, {
        Origin: origin,
      });
      assert.equal(ok.status, 101);
      assert.equal(hub.getOnlineCount(), 1);

      // Replay rejected
      const replay = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(ticketRes.payload.ticket)}`, {
        Origin: origin,
      });
      assert.equal(replay.status, 401);

      // Fill up to MAX_CONNECTIONS_PER_USER and verify cap
      const extraSockets: WebSocket[] = [ok.ws!];
      for (let i = 1; i < MAX_CONNECTIONS_PER_USER; i += 1) {
        const t = hub.issueTicket(user, reg.token, origin, host);
        assert.equal(t.ok, true);
        if (!t.ok) return;
        const conn = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(t.payload.ticket)}`, { Origin: origin });
        assert.equal(conn.status, 101);
        extraSockets.push(conn.ws!);
      }
      assert.equal(hub.getOnlineCount(), 1); // deduplicated

      const overflowTicket = hub.issueTicket(user, reg.token, origin, host);
      assert.equal(overflowTicket.ok, true);
      if (!overflowTicket.ok) return;
      const overflow = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(overflowTicket.payload.ticket)}`, {
        Origin: origin,
      });
      assert.equal(overflow.status, 429);

      // Session revocation closes sockets immediately
      const closedPromises = extraSockets.map(
        (ws) =>
          new Promise<number>((resolve) => {
            ws.once('close', (code) => resolve(code));
          }),
      );
      store.revokeSession(reg.token);
      hub.revokeSession(reg.token);
      const codes = await Promise.all(closedPromises);
      assert.ok(codes.every((code) => code === 4001));
      assert.equal(hub.getOnlineCount(), 0);

      // Expired ticket rejected
      const reg2 = await store.authenticateUser('aliceprev@example.com', 'StrongPassword123!');
      assert.ok(reg2 && 'token' in reg2);
      const user2 = store.resolveSession(reg2.token)!;
      const expTicket = hub.issueTicket(user2, reg2.token, origin, host);
      assert.equal(expTicket.ok, true);
      if (!expTicket.ok) return;
      nowMs += 31_000;
      const expAttempt = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(expTicket.payload.ticket)}`, {
        Origin: origin,
      });
      assert.equal(expAttempt.status, 401);
    } finally {
      hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('evicts removed members from private project rooms and enforces chat rate limits', async () => {
    const store = new PreviewStore();
    const server = http.createServer();
    let nowMs = Date.now();
    const hub = attachNocturneRealtimeHub(server, store, 'draftwork_session', { now: () => nowMs });
    const port = await listen(server);
    const origin = `http://127.0.0.1:${port}`;
    const host = `127.0.0.1:${port}`;

    try {
      const ownerReg = await store.registerUser({
        displayName: 'Owner Prev',
        username: 'ownerprev',
        email: 'ownerprev@example.com',
        password: 'StrongPassword123!',
        skills: ['Systems'],
      });
      const memberReg = await store.registerUser({
        displayName: 'Member Prev',
        username: 'memberprev',
        email: 'memberprev@example.com',
        password: 'StrongPassword123!',
        skills: ['UI'],
      });
      assert.ok('token' in ownerReg && 'token' in memberReg);
      const owner = store.resolveSession(ownerReg.token)!;
      const member = store.resolveSession(memberReg.token)!;

      const ownerTicket = hub.issueTicket(owner, ownerReg.token, origin, host);
      assert.equal(ownerTicket.ok, true);
      if (!ownerTicket.ok) return;
      const ownerConn = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(ownerTicket.payload.ticket)}`, {
        Origin: origin,
      });
      assert.equal(ownerConn.status, 101);
      const ownerWs = ownerConn.ws!;
      const ownerReceived: ServerRealtimeMessage[] = [];
      ownerWs.on('message', (buf) => ownerReceived.push(JSON.parse(String(buf)) as ServerRealtimeMessage));

      const project = store.createProject(owner.id, {
        name: 'Realtime Test Lab',
        shortDescription: 'Testing private room membership',
        fullDescription: 'Full description for realtime membership verification.',
        category: 'Developer tools',
        projectType: 'new_idea',
        difficulty: 'intermediate',
        technologies: ['TypeScript'],
        requiredRoles: ['contributor'],
        collaboratorsSought: 3,
        beginnersWelcome: true,
        acceptingContributors: true,
        goals: ['Verify room auth'],
        gettingStarted: 'Read the room docs.',
        visibility: 'public',
        license: 'MIT',
        contributionGuidelines: 'Be constructive.',
        codeOfConduct: 'Be respectful.',
        isDraft: false,
      });
      assert.ok('id' in project);
      store.requestToJoin(project.id, member.id, { message: 'Want to help' });
      store.updateMember(project.id, member.id, { status: 'active' }, owner.id);

      const memberTicket = hub.issueTicket(member, memberReg.token, origin, host);
      assert.equal(memberTicket.ok, true);
      if (!memberTicket.ok) return;
      const conn = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(memberTicket.payload.ticket)}`, {
        Origin: origin,
      });
      assert.equal(conn.status, 101);
      const ws = conn.ws!;
      const received: ServerRealtimeMessage[] = [];
      ws.on('message', (buf) => received.push(JSON.parse(String(buf)) as ServerRealtimeMessage));

      ws.send(JSON.stringify({ type: 'room:join', roomScope: `project:${project.slug}`, districtId: 'project-district', roomId: 'r1' }));
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(received.some((m) => m.type === 'room:history' && m.roomScope === `project:${project.slug}`));

      ws.send(JSON.stringify({
        type: 'presence:move',
        x: 42,
        y: 0,
        z: -15,
        yaw: 0.75,
        districtId: 'archive',
        roomId: 'r1',
      }));
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(
        ownerReceived.some(
          (m) =>
            m.type === 'presence:position' &&
            m.userId === member.id &&
            m.x === 42 &&
            m.z === -15 &&
            m.yaw === 0.75,
        ),
        'preview hub should send compact movement deltas to authorized project owners',
      );

      ws.send(JSON.stringify({ type: 'world:leave' }));
      await new Promise((r) => setTimeout(r, 30));
      // Advance the injected clock (real time does not affect this test clock).
      nowMs += 100;
      ws.send(JSON.stringify({
        type: 'presence:move',
        x: 43,
        y: 0,
        z: -16,
        yaw: 0.8,
        districtId: 'archive',
        roomId: 'r1',
      }));
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(
        ownerReceived.some(
          (m) => m.type === 'presence:update' && m.participant.userId === member.id && m.participant.inWorld === true,
        ),
        'the first movement after world:leave must restore the full participant snapshot',
      );

      // Remove member and trigger eviction
      store.removeMember(project.id, member.id, owner.id);
      hub.notifyMembershipChanged(project.slug, member.id);
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(received.some((m) => m.type === 'room:error' && m.roomScope === `project:${project.slug}`));

      // Rapid chat hits rate limit
      ws.send(JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: 'first' }));
      ws.send(JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: 'second' }));
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(received.some((m) => m.type === 'room:error' && m.message.includes('Slow down')));
      void CHAT_RATE_LIMIT_MS;
      ws.close();
    } finally {
      hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('enforces self-echo skip, spatial interest, invisible privacy, duplicate suppression, and periodic session revocation', async () => {
    const store = new PreviewStore();
    const server = http.createServer();
    let nowMs = Date.now();
    const hub = attachNocturneRealtimeHub(server, store, 'draftwork_session', { now: () => nowMs });
    const port = await listen(server);
    const origin = `http://127.0.0.1:${port}`;
    const host = `127.0.0.1:${port}`;

    try {
      const connect = async (name: string) => {
        const reg = await store.registerUser({
          displayName: name,
          username: name.toLowerCase(),
          email: `${name.toLowerCase()}@example.com`,
          password: 'StrongPassword123!',
          skills: ['TypeScript'],
        });
        assert.ok('token' in reg);
        const user = store.resolveSession(reg.token)!;
        const t = hub.issueTicket(user, reg.token, origin, host);
        assert.equal(t.ok, true);
        if (!t.ok) throw new Error('Ticket failed');
        const conn = await attemptWs(`ws://${host}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(t.payload.ticket)}`, { Origin: origin });
        assert.equal(conn.status, 101);
        const msgs: ServerRealtimeMessage[] = [];
        conn.ws!.on('message', (buf) => msgs.push(JSON.parse(String(buf)) as ServerRealtimeMessage));
        return { user, token: reg.token, ws: conn.ws!, msgs };
      };

      const mover = await connect('Mover');
      const near = await connect('Near');
      const far = await connect('Far');
      const wait = () => new Promise((r) => setTimeout(r, 60));

      nowMs += 100;
      far.ws.send(JSON.stringify({ type: 'presence:move', x: 900, y: 0, z: -900, yaw: 0, districtId: 'frontier', roomId: 'plaza:frontier' }));
      await wait();
      mover.msgs.length = 0;
      near.msgs.length = 0;
      far.msgs.length = 0;

      // Move near origin: near gets delta, sender gets no echo, far (>160m) gets nothing
      nowMs += 100;
      const movePacket = JSON.stringify({ type: 'presence:move', x: 5.555, y: 0, z: 36.123, yaw: 0.4444, districtId: 'central-nexus', roomId: 'cn-arrival-atrium' });
      mover.ws.send(movePacket);
      await wait();
      assert.equal(mover.msgs.filter((m) => m.type === 'presence:position').length, 0);
      assert.equal(far.msgs.filter((m) => m.type === 'presence:position').length, 0);
      const pos = near.msgs.find((m) => m.type === 'presence:position' && m.userId === mover.user.id);
      assert.ok(pos && pos.type === 'presence:position');
      assert.equal(pos.x, 5.56);

      // Duplicate identical move is suppressed
      near.msgs.length = 0;
      nowMs += 100;
      mover.ws.send(movePacket);
      await wait();
      assert.equal(near.msgs.length, 0);

      // Invisible suppresses compact deltas completely
      mover.ws.send(JSON.stringify({ type: 'presence:status', availability: 'busy', visibility: 'invisible', statusMessage: '', avatarColorHex: -1 }));
      await wait();
      near.msgs.length = 0;
      nowMs += 100;
      mover.ws.send(JSON.stringify({ type: 'presence:move', x: 8, y: 0, z: 36, yaw: 0.2, districtId: 'central-nexus', roomId: 'cn-arrival-atrium' }));
      await wait();
      assert.equal(near.msgs.filter((m) => m.type === 'presence:position').length, 0);

      // Periodic session validity check terminates revoked socket on move
      const closedCode = new Promise<number>((resolve) => far.ws.once('close', (code) => resolve(code)));
      store.revokeSession(far.token);
      nowMs += SESSION_RECHECK_INTERVAL_MS + 100;
      far.ws.send(JSON.stringify({ type: 'presence:move', x: 905, y: 0, z: -900, yaw: 0.1, districtId: 'frontier', roomId: 'plaza:frontier' }));
      assert.equal(await closedCode, 4001);

      mover.ws.close();
      near.ws.close();
    } finally {
      hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
