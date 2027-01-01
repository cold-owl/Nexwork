import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { registerAcademyRoutes } from './academyStore.ts';
import type { PreviewStore } from './store.ts';
import { mergeMentorMessages } from '../src/lib/academyMentorHistory.ts';

function startTestApp() {
  const app = express();
  app.use(express.json());
  const users = new Map([
    ['u_a', { id: 'u_a', username: 'alice', email: 'alice@example.test', display_name: 'Alice' }],
    ['u_b', { id: 'u_b', username: 'bob', email: 'bob@example.test', display_name: 'Bob' }],
  ]);
  const store = {} as PreviewStore;
  registerAcademyRoutes(app, store, (req, res) => {
    const raw = req.header('x-test-user');
    const found = raw ? users.get(raw) : undefined;
    if (!found) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return found as unknown as ReturnType<Parameters<typeof registerAcademyRoutes>[2]>;
  });

  return new Promise<{ baseUrl: string; close: () => Promise<void> }>((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((resClose) => server.close(() => resClose())),
      });
    });
  });
}

test('Express preview Mentor history supports cursor pagination, validation, isolation, and concurrent dedupe', async () => {
  const srv = await startTestApp();
  try {
    // Unauthenticated rejected with 401
    const unauth = await fetch(`${srv.baseUrl}/api/academy/mentor/messages`);
    assert.equal(unauth.status, 401);

    // Send 6 asks for Alice (= 12 messages), exceeding a page size of 4
    const allAskIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const ask = await fetch(`${srv.baseUrl}/api/academy/mentor/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-user': 'u_a' },
        body: JSON.stringify({ mode: 'hint', prompt: `Express parity question ${i}` }),
      });
      assert.equal(ask.status, 201);
      const data = (await ask.json()) as {
        userMessage: { id: string; createdAt: string };
        assistantMessage: { id: string; createdAt: string; isLiveAi: boolean };
      };
      assert.equal(
        Date.parse(data.assistantMessage.createdAt) > Date.parse(data.userMessage.createdAt),
        true,
      );
      allAskIds.push(data.userMessage.id, data.assistantMessage.id);
    }

    // Invalid cursor and limit return 400
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/academy/mentor/messages?before=bad`, { headers: { 'x-test-user': 'u_a' } })).status,
      400,
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/academy/mentor/messages?limit=51`, { headers: { 'x-test-user': 'u_a' } })).status,
      400,
    );

    // Prompt/code limits enforced identically
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/academy/mentor/ask`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-test-user': 'u_a' },
          body: JSON.stringify({ mode: 'explain', prompt: '   ' }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/academy/mentor/ask`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-test-user': 'u_a' },
          body: JSON.stringify({ mode: 'debug', prompt: 'Big snippet', code: 'x'.repeat(8001) }),
        })
      ).status,
      400,
    );

    // Paginate through Alice's 12 messages 4 at a time
    const page1Res = await fetch(`${srv.baseUrl}/api/academy/mentor/messages?limit=4`, {
      headers: { 'x-test-user': 'u_a' },
    });
    assert.equal(page1Res.status, 200);
    assert.equal(page1Res.headers.get('cache-control'), 'no-store');
    const page1 = (await page1Res.json()) as {
      messages: Array<{ id: string; role: 'user' | 'assistant'; content: string; lessonId: string | null; provider: string; isLiveAi: boolean; createdAt: string }>;
      hasMore: boolean;
      nextCursor: string | null;
      limit: number;
    };
    assert.equal(page1.messages.length, 4);
    assert.equal(page1.hasMore, true);
    assert.ok(page1.nextCursor);

    // Simulate concurrent send while fetching older page 2
    const [olderRes, concurrentAskRes] = await Promise.all([
      fetch(`${srv.baseUrl}/api/academy/mentor/messages?limit=4&before=${encodeURIComponent(page1.nextCursor!)}`, {
        headers: { 'x-test-user': 'u_a' },
      }),
      fetch(`${srv.baseUrl}/api/academy/mentor/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-user': 'u_a' },
        body: JSON.stringify({ mode: 'explain', prompt: 'Concurrent new question mid-fetch' }),
      }),
    ]);
    assert.equal(olderRes.status, 200);
    assert.equal(concurrentAskRes.status, 201);
    const page2 = (await olderRes.json()) as typeof page1;
    const concurrentAsk = (await concurrentAskRes.json()) as {
      userMessage: (typeof page1.messages)[number];
      assistantMessage: (typeof page1.messages)[number];
    };
    assert.equal(page2.messages.length, 4);
    assert.equal(page2.hasMore, true);
    assert.ok(page2.nextCursor);

    const page3 = (await (
      await fetch(`${srv.baseUrl}/api/academy/mentor/messages?limit=4&before=${encodeURIComponent(page2.nextCursor!)}`, {
        headers: { 'x-test-user': 'u_a' },
      })
    ).json()) as typeof page1;
    assert.equal(page3.messages.length, 4);
    assert.equal(page3.hasMore, false);
    assert.equal(page3.nextCursor, null);

    // Merge all pages + concurrent send; confirm zero dupes and exact chronological order
    let merged = mergeMentorMessages([], page1.messages);
    merged = mergeMentorMessages(merged, [concurrentAsk.userMessage, concurrentAsk.assistantMessage]);
    merged = mergeMentorMessages(merged, page2.messages);
    merged = mergeMentorMessages(merged, page3.messages);
    assert.equal(merged.length, 14);
    assert.deepEqual(
      merged.map((m) => m.id),
      [...allAskIds, concurrentAsk.userMessage.id, concurrentAsk.assistantMessage.id],
    );

    // Bob cannot see Alice's messages even with Alice's cursor
    const bob = (await (
      await fetch(`${srv.baseUrl}/api/academy/mentor/messages?limit=4&before=${encodeURIComponent(page1.nextCursor!)}`, {
        headers: { 'x-test-user': 'u_b' },
      })
    ).json()) as typeof page1;
    assert.deepEqual(bob.messages, []);
  } finally {
    await srv.close();
  }
});
