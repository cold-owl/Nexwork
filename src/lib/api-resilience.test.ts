import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, apiRequest, isSameOriginApi, setAuthToken } from '../services/api.ts';

test('apiRequest sends X-Draftwork-Cookie-Only on same-origin auth and handles blocked requests gracefully', async () => {
  const originalFetch = globalThis.fetch;
  setAuthToken(null);
  let calls = 0;

  try {
    assert.equal(isSameOriginApi(), true);

    // 1. Login opts into cookie-only mode with credentials: 'include' and CSRF header
    let capturedHeaders: Headers | null = null;
    let capturedCredentials: RequestCredentials | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      capturedHeaders = new Headers(init?.headers);
      capturedCredentials = init?.credentials;
      return new Response(JSON.stringify({ user: { id: 'u-1', username: 'coldowl' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const loginRes = await apiRequest<{ user: { username: string }; token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'coldowl', password: 'Password123!' }),
    });
    assert.equal(loginRes.user.username, 'coldowl');
    assert.equal(loginRes.token, undefined);
    const headersToCheck = capturedHeaders as Headers | null;
    assert.ok(headersToCheck, 'Expected request headers to be captured');
    assert.equal(headersToCheck.get('X-Draftwork-Cookie-Only'), '1');
    assert.equal(headersToCheck.get('X-Requested-With'), 'Draftwork');
    assert.equal(capturedCredentials, 'include');

    // 2. Blocked external/content-blocker network failure produces clear ApiError with no retry loop
    calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/community'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 0);
        assert.match(err.message, /privacy\/content-blocker/i);
        return true;
      }
    );
    assert.equal(calls, 1, 'Blocked requests must fail cleanly without endless retries');

    // 3. AbortError passes through untouched
    globalThis.fetch = (async () => {
      throw new DOMException('Aborted', 'AbortError');
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/community'),
      (err: unknown) => err instanceof DOMException && err.name === 'AbortError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});
