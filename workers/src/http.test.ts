import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_JSON_BODY_BYTES, readBoundedTextBody, readJsonBody } from './http.ts';

test('readBoundedTextBody preserves exact raw text for webhook signature verification', async () => {
  const raw = ' { "zen": "raw bytes stay unmodified", "n": 2 } ';
  const request = new Request('https://api.example.test/api/webhooks/github', {
    method: 'POST',
    body: raw,
  });
  assert.deepEqual(await readBoundedTextBody(request), { ok: true, text: raw });
});

test('readJsonBody parses bounded JSON bodies', async () => {
  const request = new Request('https://api.example.test/api/example', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value: 'ok' }),
  });
  assert.deepEqual(await readJsonBody<{ value: string }>(request), {
    ok: true,
    data: { value: 'ok' },
  });
});

test('readJsonBody rejects an oversized body without a Content-Length header', async () => {
  const request = new Request('https://api.example.test/api/example', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // Request constructor does not add a Content-Length header for this body.
    body: 'x'.repeat(MAX_JSON_BODY_BYTES + 1),
  });
  assert.equal(request.headers.has('content-length'), false);
  assert.deepEqual(await readJsonBody(request), {
    ok: false,
    status: 413,
    error: 'Request payload is too large.',
  });
});

test('readJsonBody rejects invalid Content-Length headers before reading', async () => {
  const request = new Request('https://api.example.test/api/example', {
    method: 'POST',
    headers: { 'content-length': '-1' },
  });
  assert.deepEqual(await readJsonBody(request), {
    ok: false,
    status: 400,
    error: 'Invalid Content-Length header.',
  });
});

test('readJsonBody preserves empty-body and malformed-JSON behavior', async () => {
  const empty = new Request('https://api.example.test/api/example', { method: 'POST' });
  assert.deepEqual(await readJsonBody(empty), { ok: true, data: {} });

  const malformed = new Request('https://api.example.test/api/example', {
    method: 'POST',
    body: '{invalid json',
  });
  assert.deepEqual(await readJsonBody(malformed), {
    ok: false,
    status: 400,
    error: 'Invalid JSON request body.',
  });
});
