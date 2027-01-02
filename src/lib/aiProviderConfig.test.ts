import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiProviderHealthCheck,
  clampMaxOutputTokens,
  clampTimeoutMs,
  computeRetryDelayMs,
  fetchWithRetryPolicy,
  isPrivateOrBlockedHost,
  MAX_AI_RESPONSE_BYTES,
  mapHttpStatusToAiError,
  resolveAiProviderConfig,
  toPublicAiDiagnostics,
  validateExternalAiEndpoint,
} from './aiProviderConfig';

test('resolveAiProviderConfig enforces explicit provider, explicit model, and credential isolation', () => {
  const implicit = resolveAiProviderConfig({ GEMINI_API_KEY: 'secret-gem' }, 'academy');
  assert.equal(implicit.configured, false);
  assert.equal(implicit.model, null);

  const missingModel = resolveAiProviderConfig({ ACADEMY_AI_PROVIDER: 'gemini', ACADEMY_AI_API_KEY: 'secret-gem' }, 'academy');
  assert.equal(missingModel.configured, false);
  assert.equal(missingModel.diagnosticCode, 'MISSING_MODEL');

  const crossProvider = resolveAiProviderConfig({
    ACADEMY_AI_PROVIDER: 'openai',
    ACADEMY_AI_MODEL: 'gpt-4o-mini-explicit',
    GEMINI_API_KEY: 'secret-gem',
  }, 'academy');
  assert.equal(crossProvider.configured, false);
  assert.equal(crossProvider.apiKey, null);

  const valid = resolveAiProviderConfig({
    ACADEMY_AI_PROVIDER: 'gemini',
    ACADEMY_AI_MODEL: 'gemini-explicit-2',
    GEMINI_API_KEY: 'super-secret-value',
  }, 'academy');
  assert.equal(valid.configured, true);
  assert.equal(valid.provider, 'gemini');
  assert.equal(valid.model, 'gemini-explicit-2');

  const diag = toPublicAiDiagnostics(valid);
  assert.equal(diag.configured, true);
  assert.doesNotMatch(JSON.stringify(diag), /super-secret-value/);

  const health = buildAiProviderHealthCheck(valid, '2026-12-27T10:00:00.000Z');
  assert.equal(health.ok, true);
  assert.equal(health.status, 'ready');
  assert.equal(health.checkedAt, '2026-12-27T10:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(health), /super-secret-value/);
});

test('isPrivateOrBlockedHost blocks IPv4/IPv6 bypasses, CGNAT, and metadata endpoints', () => {
  const blocked = [
    'localhost',
    'api.localhost',
    'service.internal',
    'printer.local',
    'metadata.google.internal',
    '127.0.0.1',
    '127.1',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '10.0.0.1',
    '172.16.0.5',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
  ];
  for (const host of blocked) {
    assert.equal(isPrivateOrBlockedHost(host), true, `Expected ${host} to be blocked`);
  }

  assert.equal(isPrivateOrBlockedHost('::ffff:7f00:1'), true);
  assert.equal(isPrivateOrBlockedHost('64:ff9b::127.0.0.1'), true);
  assert.equal(isPrivateOrBlockedHost('api.openai.com'), false);
  assert.equal(isPrivateOrBlockedHost('generativelanguage.googleapis.com'), false);
  assert.equal(validateExternalAiEndpoint('http://api.openai.com/v1/chat/completions').ok, false);
  assert.equal(validateExternalAiEndpoint('https://100.64.0.1/v1/chat/completions').ok, false);
  assert.equal(validateExternalAiEndpoint('https://user:secret@api.openai.com/v1/chat/completions').ok, false);
  assert.equal(validateExternalAiEndpoint('https://api.openai.com/v1/chat/completions?key=abc').ok, false);
  assert.equal(validateExternalAiEndpoint('https://api.openai.com/v1/chat/completions').ok, true);
});

test('fetchWithRetryPolicy enforces redirect: manual and rejects 3xx responses without retrying', async () => {
  let calls = 0;
  let capturedRedirect: RequestRedirect | undefined;
  await assert.rejects(
    () =>
      fetchWithRetryPolicy(
        'https://api.openai.com/v1/chat/completions',
        { method: 'POST' },
        {
          policy: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5, retryableStatuses: [502, 503] },
          fetchImpl: async (_url, init) => {
            calls += 1;
            capturedRedirect = init?.redirect;
            return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
          },
        },
      ),
    /redirect/i,
  );
  assert.equal(capturedRedirect, 'manual');
  assert.equal(calls, 1);
});

test('fetchWithRetryPolicy keeps the timeout active while reading the response body', async () => {
  await assert.rejects(
    fetchWithRetryPolicy(
      'https://api.openai.com/v1/chat/completions',
      { method: 'POST' },
      {
        timeoutMs: 1000,
        policy: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5, retryableStatuses: [502, 503] },
        fetchImpl: async () => new Response(new ReadableStream<Uint8Array>({
          start() {
            // Response headers arrive immediately, but the body never completes.
          },
        }), { status: 200 }),
      },
    ),
    (error: unknown) => error instanceof Error && error.name === 'AbortError',
  );
});

test('fetchWithRetryPolicy rejects oversized upstream response bodies without retrying', async () => {
  let calls = 0;
  await assert.rejects(
    fetchWithRetryPolicy(
      'https://api.openai.com/v1/chat/completions',
      { method: 'POST' },
      {
        policy: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5, retryableStatuses: [502, 503] },
        fetchImpl: async () => {
          calls += 1;
          return new Response('x'.repeat(MAX_AI_RESPONSE_BYTES + 1), { status: 200 });
        },
      },
    ),
    (error: unknown) => error instanceof Error && error.name === 'ResponseBodyTooLargeError',
  );
  assert.equal(calls, 1);
});

test('clamping, HTTP status mapping, and retry delay math stay bounded', () => {
  assert.ok(clampTimeoutMs(100) >= 1_000);
  assert.ok(clampTimeoutMs(999_999) <= 60_000);
  assert.ok(clampMaxOutputTokens(10) >= 64);
  assert.ok(clampMaxOutputTokens(999_999) <= 32_768);

  assert.equal(mapHttpStatusToAiError(401, 'OpenAI', 'gpt-test').code, 'AI_AUTH_ERROR');
  assert.equal(mapHttpStatusToAiError(429, 'OpenAI', 'gpt-test').code, 'AI_RATE_LIMITED');
  assert.equal(mapHttpStatusToAiError(503, 'OpenAI', 'gpt-test').code, 'AI_UPSTREAM_ERROR');

  const d0 = computeRetryDelayMs(0);
  const d1 = computeRetryDelayMs(1);
  assert.ok(d1 >= d0);
  assert.ok(computeRetryDelayMs(20) <= 10_000);
});
