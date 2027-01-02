import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ResponseBodyTooLargeError,
  fetchResponseWithTimeout,
} from './boundedFetch.ts';

test('bounded fetch preserves normal response status, headers, and payload', async () => {
  const response = await fetchResponseWithTimeout(
    async () => new Response('{"ok":true}', {
      status: 201,
      headers: {
        'content-type': 'application/json',
        'content-length': '11',
      },
    }),
    'https://provider.example.test/token',
    { method: 'POST' },
    { timeoutMs: 1000, maxResponseBytes: 1024 },
  );
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(response.headers.get('content-length'), null);
  assert.deepEqual(await response.json(), { ok: true });
});

test('bounded fetch keeps the deadline active after response headers arrive', async () => {
  await assert.rejects(
    fetchResponseWithTimeout(
      async () => new Response(new ReadableStream<Uint8Array>({
        start() {
          // Simulate a server that sends headers and then stalls forever.
        },
      }), { status: 200 }),
      'https://provider.example.test/slow-body',
      { method: 'GET' },
      { timeoutMs: 15, maxResponseBytes: 1024 },
    ),
    (error: unknown) => error instanceof Error && error.name === 'AbortError',
  );
});

test('bounded fetch rejects a response whose declared length exceeds its cap', async () => {
  await assert.rejects(
    fetchResponseWithTimeout(
      async () => new Response('oversized', {
        status: 200,
        headers: { 'content-length': '9' },
      }),
      'https://provider.example.test/large',
      { method: 'GET' },
      { timeoutMs: 1000, maxResponseBytes: 8 },
    ),
    ResponseBodyTooLargeError,
  );
});

test('bounded fetch rejects chunked bodies that cross the cap while streaming', async () => {
  await assert.rejects(
    fetchResponseWithTimeout(
      async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(5));
          controller.enqueue(new Uint8Array(4));
          controller.close();
        },
      }), { status: 200 }),
      'https://provider.example.test/chunked-large',
      { method: 'GET' },
      { timeoutMs: 1000, maxResponseBytes: 8 },
    ),
    ResponseBodyTooLargeError,
  );
});

test('bounded fetch reconstructs bodyless HTTP statuses without illegal response bodies', async () => {
  const response = await fetchResponseWithTimeout(
    async () => new Response(null, { status: 204 }),
    'https://provider.example.test/no-content',
    { method: 'GET' },
    { timeoutMs: 1000 },
  );
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
});
