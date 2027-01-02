/**
 * Reusable server-side GitHub OAuth & API helper for Cloudflare Workers (Web Crypto + Fetch).
 *
 * Security invariants:
 * - Strictly pinned official GitHub HTTPS endpoints (no arbitrary host fetching).
 * - AES-256-GCM encryption at rest with fresh 12-byte CSPRNG IV and bound AAD.
 * - Requires a dedicated 32-byte GITHUB_TOKEN_ENCRYPTION_KEY (base64/base64url or 64-char hex).
 * - Never logs authorization codes, access tokens, client secrets, or encryption keys.
 * - Never fabricates GitHub account or repository metadata.
 */
import { base64UrlEncode } from '../../src/lib/phase4.ts';
import type { D1Database } from './types.ts';

export const GITHUB_OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API_USER_URL = 'https://api.github.com/user';
export const GITHUB_API_VERSION = '2022-11-28';
export const GITHUB_MIN_SCOPES: readonly string[] = ['read:user', 'user:email'];
export const GITHUB_MIN_SCOPE_STRING = GITHUB_MIN_SCOPES.join(' ');
export const PRODUCTION_GITHUB_CALLBACK_URI =
  'https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback';
export const PRODUCTION_GITHUB_LAUNCH_URI =
  'https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/launch';
export const DEFAULT_GITHUB_FRONTEND_URL = 'https://draftwork-ewr.pages.dev';

const ENVELOPE_PREFIX = 'v1';
const DEFAULT_TIMEOUT_MS = 10_000;
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const ALLOWED_AVATAR_HOST = 'avatars.githubusercontent.com';

export interface SanitizedGithubProfile {
  githubUserId: string;
  login: string;
  profileUrl: string;
  avatarUrl: string | null;
}

export type GithubTokenExchangeResult =
  | { ok: true; accessToken: string; scope: string; tokenType: string }
  | { ok: false; code: string; error: string; status: number };

export type GithubApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code:
        | 'revoked_or_expired'
        | 'rate_limited'
        | 'invalid_profile'
        | 'api_error'
        | 'network_error'
        | 'timeout';
      error: string;
      status: number;
      retryAfterSeconds?: number;
    };

export interface GithubClientOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function base64UrlDecode(raw: string): Uint8Array | null {
  try {
    const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Parses a dedicated 32-byte encryption key from 64-char hex or base64/base64url.
 * Returns null if missing, malformed, or not strictly 32 bytes (256 bits).
 */
export function parseGithubEncryptionKey(rawKey: string | undefined | null): Uint8Array | null {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  if (!trimmed) return null;

  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }

  if (!/^[A-Za-z0-9+/=_-]{43,44}$/.test(trimmed)) {
    return null;
  }
  const decoded = base64UrlDecode(trimmed);
  if (!decoded || decoded.byteLength !== 32) {
    return null;
  }
  return decoded;
}

export function isValidGithubEncryptionKey(rawKey: string | undefined | null): boolean {
  return parseGithubEncryptionKey(rawKey) !== null;
}

async function importAesGcmKey(rawKey: string, usage: KeyUsage): Promise<CryptoKey> {
  const bytes = parseGithubEncryptionKey(rawKey);
  if (!bytes) {
    throw new Error('GITHUB_TOKEN_ENCRYPTION_KEY must be a valid 32-byte base64 or 64-character hex key.');
  }
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return crypto.subtle.importKey('raw', buffer, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

/**
 * Encrypts sensitive strings with AES-256-GCM, a fresh 12-byte IV, and bound AAD.
 * Envelope format: `v1:<iv_base64url>:<ciphertext_and_tag_base64url>`.
 */
export async function encryptGithubSecret(
  plaintext: string,
  rawKey: string,
  aad: string,
): Promise<string> {
  const key = await importAesGcmKey(rawKey, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const additionalData = new TextEncoder().encode(aad);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    encoded,
  );
  return `${ENVELOPE_PREFIX}:${base64UrlEncode(iv)}:${base64UrlEncode(new Uint8Array(ciphertext))}`;
}

/**
 * Decrypts a `v1:<iv>:<ciphertext>` AES-256-GCM envelope verifying the bound AAD.
 * Returns null on tampering, wrong key, wrong AAD, or malformed envelope.
 */
export async function decryptGithubSecret(
  envelope: string,
  rawKey: string,
  aad: string,
): Promise<string | null> {
  if (typeof envelope !== 'string') return null;
  const parts = envelope.split(':');
  if (parts.length !== 3 || parts[0] !== ENVELOPE_PREFIX) return null;
  const iv = base64UrlDecode(parts[1]);
  const ciphertext = base64UrlDecode(parts[2]);
  if (!iv || iv.byteLength !== 12 || !ciphertext || ciphertext.byteLength < 16) {
    return null;
  }
  try {
    const key = await importAesGcmKey(rawKey, 'decrypt');
    const ivBuf = iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer;
    const ctBuf = ciphertext.buffer.slice(
      ciphertext.byteOffset,
      ciphertext.byteOffset + ciphertext.byteLength,
    ) as ArrayBuffer;
    const additionalData = new TextEncoder().encode(aad);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBuf, additionalData },
      key,
      ctBuf,
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  }
}

export function buildTokenAad(userId: string, githubUserId: string): string {
  return `draftwork:github_oauth_token:v1:${userId}:${githubUserId}`;
}

export function buildPkceAad(userId: string, stateHash: string): string {
  return `draftwork:github_oauth_pkce:v1:${userId}:${stateHash}`;
}

export function buildLaunchTicketAad(): string {
  return 'draftwork:github_oauth_launch_ticket:v1';
}

/**
 * Validates and sanitizes a GitHub `/user` profile response.
 * Never trusts arbitrary URLs or malformed usernames.
 */
export function sanitizeGithubProfile(raw: unknown): SanitizedGithubProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  const rawId = record.id;
  if (typeof rawId !== 'number' || !Number.isSafeInteger(rawId) || rawId <= 0) {
    return null;
  }
  const githubUserId = String(rawId);

  const rawLogin = typeof record.login === 'string' ? record.login.trim() : '';
  if (!GITHUB_LOGIN_RE.test(rawLogin)) {
    return null;
  }

  // Always reconstruct canonical profile URL strictly from the validated login.
  const profileUrl = `https://github.com/${encodeURIComponent(rawLogin)}`;

  let avatarUrl: string | null = null;
  if (typeof record.avatar_url === 'string' && record.avatar_url.trim()) {
    try {
      const parsed = new URL(record.avatar_url.trim());
      if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === ALLOWED_AVATAR_HOST) {
        avatarUrl = parsed.toString();
      }
    } catch {
      avatarUrl = null;
    }
  }

  return { githubUserId, login: rawLogin, profileUrl, avatarUrl };
}

export function normalizeGithubScopes(rawScope: string | undefined | null): string {
  if (typeof rawScope !== 'string') return '';
  const allowedTokens = rawScope
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9:_-]{1,64}$/.test(s));
  return Array.from(new Set(allowedTokens)).join(' ');
}

function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const parsed = Number.parseInt(retryAfter, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  if (remaining === '0' && reset) {
    const resetSec = Number.parseInt(reset, 10);
    if (Number.isFinite(resetSec)) {
      const delta = resetSec - Math.floor(Date.now() / 1000);
      if (delta > 0) return delta;
    }
  }
  return undefined;
}

export const MAX_GITHUB_RESPONSE_BYTES = 5 * 1024 * 1024;

class GithubResponseTooLargeError extends Error {
  constructor() {
    super('GitHub response exceeded the configured size limit.');
    this.name = 'GithubResponseTooLargeError';
  }
}

/**
 * Fetch and fully buffer a bounded response before clearing the deadline.
 * A timeout around fetch() alone only covers response headers, not JSON/text
 * consumption; a slow body could otherwise hang after the timer was cleared.
 */
async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxResponseBytes = MAX_GITHUB_RESPONSE_BYTES,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let onAbort: (() => void) | null = null;

  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const declaredLength = response.headers.get('content-length');
    if (declaredLength !== null) {
      const length = Number(declaredLength);
      if (!Number.isSafeInteger(length) || length < 0) {
        await response.body?.cancel().catch(() => {});
        throw new Error('GitHub returned an invalid Content-Length header.');
      }
      if (length > maxResponseBytes) {
        await response.body?.cancel().catch(() => {});
        throw new GithubResponseTooLargeError();
      }
    }

    if (!response.body) {
      return new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    reader = response.body.getReader();
    let rejectAbort!: (reason: Error) => void;
    const aborted = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });
    onAbort = () => rejectAbort(new DOMException('GitHub response body timed out.', 'AbortError'));
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener('abort', onAbort, { once: true });

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const part = await Promise.race([reader.read(), aborted]);
      if (part.done) break;
      if (!part.value) continue;
      totalBytes += part.value.byteLength;
      if (totalBytes > maxResponseBytes) throw new GithubResponseTooLargeError();
      chunks.push(part.value);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new Response(totalBytes > 0 ? bytes : null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } catch (error) {
    await reader?.cancel().catch(() => {});
    if (controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) {
      throw new DOMException('GitHub request timed out.', 'AbortError');
    }
    throw error;
  } finally {
    if (onAbort) controller.signal.removeEventListener('abort', onAbort);
    try {
      reader?.releaseLock();
    } catch {
      // A failed or cancelled body stream may already have released its reader.
    }
    clearTimeout(timer);
  }
}

/**
 * Exchanges a GitHub OAuth authorization code server-side using the official token endpoint.
 */
export async function exchangeGithubOAuthCode(
  params: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
    codeVerifier?: string;
  },
  options: GithubClientOptions = {},
): Promise<GithubTokenExchangeResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const body = new URLSearchParams();
  body.set('client_id', params.clientId);
  body.set('client_secret', params.clientSecret);
  body.set('code', params.code);
  body.set('redirect_uri', params.redirectUri);
  if (params.codeVerifier) {
    body.set('code_verifier', params.codeVerifier);
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      GITHUB_OAUTH_TOKEN_URL,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Draftwork-OAuth',
        },
        body: body.toString(),
      },
      timeoutMs,
    );
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isTooLarge = err instanceof Error && err.name === 'GithubResponseTooLargeError';
    return {
      ok: false,
      code: isAbort ? 'timeout' : 'token_exchange_failed',
      error: isAbort
        ? 'Timed out waiting for GitHub token exchange.'
        : isTooLarge
          ? 'GitHub returned an oversized token response.'
          : 'Unable to reach GitHub token endpoint.',
      status: isAbort ? 504 : 502,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: 'token_exchange_failed',
      error: 'GitHub token exchange was rejected.',
      status: response.status >= 400 && response.status < 600 ? response.status : 502,
    };
  }

  let payload: Record<string, unknown>;
  try {
    const parsed = await response.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('non-object');
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      code: 'token_exchange_failed',
      error: 'GitHub returned an invalid token response.',
      status: 502,
    };
  }

  if (typeof payload.error === 'string' && payload.error.trim()) {
    const rawErr = payload.error.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    return {
      ok: false,
      code: rawErr === 'bad_verification_code' ? 'invalid_code' : 'token_exchange_failed',
      error:
        rawErr === 'bad_verification_code'
          ? 'The GitHub authorization code is invalid or expired.'
          : 'GitHub declined the authorization code exchange.',
      status: 400,
    };
  }

  const accessToken = typeof payload.access_token === 'string' ? payload.access_token.trim() : '';
  if (!accessToken) {
    return {
      ok: false,
      code: 'token_exchange_failed',
      error: 'GitHub did not return an access token.',
      status: 502,
    };
  }

  return {
    ok: true,
    accessToken,
    scope: normalizeGithubScopes(typeof payload.scope === 'string' ? payload.scope : ''),
    tokenType: typeof payload.token_type === 'string' ? payload.token_type : 'bearer',
  };
}

/**
 * Fetches and sanitizes the authenticated user's profile from GitHub's official `/user` API.
 * Explicitly classifies revoked tokens (401), rate limits (403/429), timeouts, and API failures.
 */
export async function fetchGithubAuthenticatedUser(
  accessToken: string,
  options: GithubClientOptions = {},
): Promise<GithubApiResult<SanitizedGithubProfile>> {
  if (!accessToken || !accessToken.trim()) {
    return {
      ok: false,
      code: 'revoked_or_expired',
      error: 'No GitHub access token is available.',
      status: 401,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      GITHUB_API_USER_URL,
      {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${accessToken.trim()}`,
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'User-Agent': 'Draftwork-OAuth',
        },
      },
      timeoutMs,
    );
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isTooLarge = err instanceof Error && err.name === 'GithubResponseTooLargeError';
    return {
      ok: false,
      code: isAbort ? 'timeout' : 'api_error',
      error: isAbort
        ? 'Timed out waiting for GitHub profile API.'
        : isTooLarge
          ? 'GitHub returned an oversized profile response.'
          : 'Unable to reach GitHub profile API.',
      status: isAbort ? 504 : 502,
    };
  }

  if (response.status === 401) {
    return {
      ok: false,
      code: 'revoked_or_expired',
      error: 'GitHub access token was revoked or expired. Please reconnect your GitHub account.',
      status: 401,
    };
  }

  const retryAfterSeconds = parseRetryAfterSeconds(response.headers);
  if (response.status === 429 || (response.status === 403 && retryAfterSeconds !== undefined)) {
    return {
      ok: false,
      code: 'rate_limited',
      error: 'GitHub API rate limit exceeded. Please try again later.',
      status: 429,
      retryAfterSeconds,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: 'api_error',
      error: 'Failed to retrieve profile from GitHub API.',
      status: response.status >= 400 && response.status < 600 ? response.status : 502,
    };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return {
      ok: false,
      code: 'invalid_profile',
      error: 'GitHub returned an unreadable profile response.',
      status: 502,
    };
  }

  const profile = sanitizeGithubProfile(raw);
  if (!profile) {
    return {
      ok: false,
      code: 'invalid_profile',
      error: 'GitHub profile response failed validation.',
      status: 502,
    };
  }

  return { ok: true, data: profile };
}

export async function loadAndDecryptUserGithubToken(
  db: D1Database,
  userId: string,
  encryptionKey: string,
): Promise<
  | { ok: true; accessToken: string; githubUserId: string; scopes: string }
  | { ok: false; code: 'not_linked' | 'key_invalid' | 'decrypt_failed' }
> {
  if (!isValidGithubEncryptionKey(encryptionKey)) {
    return { ok: false, code: 'key_invalid' };
  }
  const row = await db
    .prepare(
      `SELECT github_user_id, encrypted_access_token, scopes
       FROM github_oauth_credentials
       WHERE user_id = ?`,
    )
    .bind(userId)
    .first<{ github_user_id: string; encrypted_access_token: string; scopes: string }>();
  if (!row) {
    return { ok: false, code: 'not_linked' };
  }
  const accessToken = await decryptGithubSecret(
    row.encrypted_access_token,
    encryptionKey,
    buildTokenAad(userId, row.github_user_id),
  );
  if (!accessToken) {
    return { ok: false, code: 'decrypt_failed' };
  }
  return {
    ok: true,
    accessToken,
    githubUserId: row.github_user_id,
    scopes: row.scopes,
  };
}

/**
 * Reusable helper: decrypts a linked user's stored GitHub token and fetches their
 * live GitHub profile. Never fabricates data or exposes the token.
 */
export async function fetchLinkedUserGithubProfile(
  db: D1Database,
  userId: string,
  encryptionKey: string,
  options: GithubClientOptions = {},
): Promise<
  | GithubApiResult<SanitizedGithubProfile>
  | { ok: false; code: 'not_linked' | 'key_invalid' | 'decrypt_failed'; error: string; status: number }
> {
  const tokenRes = await loadAndDecryptUserGithubToken(db, userId, encryptionKey);
  if (!tokenRes.ok) {
    if (tokenRes.code === 'not_linked') {
      return { ok: false, code: 'not_linked', error: 'No GitHub account is linked.', status: 404 };
    }
    if (tokenRes.code === 'key_invalid') {
      return {
        ok: false,
        code: 'key_invalid',
        error: 'GITHUB_TOKEN_ENCRYPTION_KEY is not configured properly.',
        status: 501,
      };
    }
    return {
      ok: false,
      code: 'decrypt_failed',
      error: 'Unable to decrypt stored GitHub credentials. Please reconnect your GitHub account.',
      status: 500,
    };
  }
  return fetchGithubAuthenticatedUser(tokenRes.accessToken, options);
}

// ---------------------------------------------------------------------------
// Extended GitHub REST & GraphQL Client Helpers (strictly pinned HTTPS hosts)
// ---------------------------------------------------------------------------

export const GITHUB_API_ORIGIN = 'https://api.github.com';
export const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';
const GITHUB_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const GITHUB_BRANCH_RE = /^(?!\/)(?!.*\.\.)(?!.*[\s~^:?*\[\\\x00-\x1f\x7f])[A-Za-z0-9._/-]{1,150}$/;
const GITHUB_SHA_RE = /^[a-fA-F0-9]{7,64}$/;

export function isValidGithubOwner(value: string): boolean {
  return GITHUB_OWNER_RE.test(value);
}

export function isValidGithubRepoName(value: string): boolean {
  return GITHUB_REPO_RE.test(value) && value !== '.' && value !== '..';
}

export function isValidGithubRef(value: string): boolean {
  return GITHUB_BRANCH_RE.test(value) && !value.endsWith('/') && !value.endsWith('.lock');
}

export function isValidGithubSha(value: string): boolean {
  return GITHUB_SHA_RE.test(value);
}

export function sanitizeExternalGithubUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'github.com' || host === 'www.github.com' || host.endsWith('.github.com') || host === 'avatars.githubusercontent.com') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeSafeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export interface GithubRestRequestOptions extends GithubClientOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  etag?: string | null;
  accept?: string;
}

export type GithubRestResult<T> =
  | {
      ok: true;
      notModified: boolean;
      status: number;
      data: T | null;
      etag: string | null;
      rateLimitRemaining: number | null;
      rateLimitReset: number | null;
      linkHeader: string | null;
    }
  | {
      ok: false;
      code:
        | 'revoked_or_expired'
        | 'permission_denied'
        | 'not_found'
        | 'rate_limited'
        | 'validation_failed'
        | 'conflict'
        | 'api_error'
        | 'network_error'
        | 'timeout';
      error: string;
      status: number;
      rateLimitRemaining: number | null;
      retryAfterSeconds?: number;
    };

function parseRemaining(headers: Headers): number | null {
  const val = headers.get('x-ratelimit-remaining');
  if (val === null) return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : null;
}

function parseReset(headers: Headers): number | null {
  const val = headers.get('x-ratelimit-reset');
  if (val === null) return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Issues an authenticated request strictly to `https://api.github.com/<path>`.
 * Never forwards arbitrary URLs or logs credentials.
 */
export async function githubRestRequest<T = unknown>(
  accessToken: string,
  apiPath: string,
  options: GithubRestRequestOptions = {},
): Promise<GithubRestResult<T>> {
  if (!apiPath.startsWith('/') || apiPath.startsWith('//') || apiPath.includes('..')) {
    return {
      ok: false,
      code: 'validation_failed',
      error: 'Invalid GitHub API path.',
      status: 400,
      rateLimitRemaining: null,
    };
  }
  const url = `${GITHUB_API_ORIGIN}${apiPath}`;
  const parsed = new URL(url);
  if (parsed.origin !== GITHUB_API_ORIGIN) {
    return {
      ok: false,
      code: 'validation_failed',
      error: 'GitHub API host check failed.',
      status: 400,
      rateLimitRemaining: null,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: options.accept ?? 'application/vnd.github+json',
    Authorization: `Bearer ${accessToken.trim()}`,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': 'Draftwork-GitHub-Integration',
  };
  if (method === 'GET' && options.etag) {
    headers['If-None-Match'] = options.etag;
  }
  let body: string | undefined;
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(fetchImpl, parsed.toString(), { method, headers, body }, timeoutMs);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isTooLarge = err instanceof Error && err.name === 'GithubResponseTooLargeError';
    return {
      ok: false,
      code: isAbort ? 'timeout' : 'api_error',
      error: isAbort
        ? 'Timed out waiting for GitHub API.'
        : isTooLarge
          ? 'GitHub returned an oversized response.'
          : 'Unable to reach GitHub API.',
      status: isAbort ? 504 : 502,
      rateLimitRemaining: null,
    };
  }

  const rateLimitRemaining = parseRemaining(response.headers);
  const rateLimitReset = parseReset(response.headers);
  const etag = response.headers.get('etag');
  const linkHeader = response.headers.get('link');

  if (response.status === 304) {
    return {
      ok: true,
      notModified: true,
      status: 304,
      data: null,
      etag: etag ?? options.etag ?? null,
      rateLimitRemaining,
      rateLimitReset,
      linkHeader,
    };
  }

  if (response.status === 204) {
    return {
      ok: true,
      notModified: false,
      status: 204,
      data: null,
      etag,
      rateLimitRemaining,
      rateLimitReset,
      linkHeader,
    };
  }

  if (response.status === 401) {
    return {
      ok: false,
      code: 'revoked_or_expired',
      error: 'Your GitHub authorization has expired or been revoked. Please reconnect GitHub in Settings.',
      status: 401,
      rateLimitRemaining,
    };
  }

  const retryAfterSeconds = parseRetryAfterSeconds(response.headers);
  if (response.status === 429 || (response.status === 403 && retryAfterSeconds !== undefined)) {
    return {
      ok: false,
      code: 'rate_limited',
      error: 'GitHub API rate limit reached. Cached data is shown where available — please retry later.',
      status: 429,
      rateLimitRemaining,
      retryAfterSeconds,
    };
  }

  if (response.status === 403) {
    let message = 'Your GitHub token does not have permission for this action or resource.';
    try {
      const payload = (await response.json()) as { message?: string };
      if (payload?.message && typeof payload.message === 'string') {
        if (/resource not accessible|insufficient|scope/i.test(payload.message)) {
          message = 'Additional GitHub permissions are required for this resource. Reauthorize in Settings to upgrade scopes.';
        } else if (/saml|sso/i.test(payload.message)) {
          message = 'This organization requires SAML SSO authorization for your GitHub connection.';
        } else if (/disabled/i.test(payload.message)) {
          message = payload.message.slice(0, 180);
        }
      }
    } catch {
      // Keep default permission message
    }
    return {
      ok: false,
      code: 'permission_denied',
      error: message,
      status: 403,
      rateLimitRemaining,
    };
  }

  if (response.status === 404) {
    return {
      ok: false,
      code: 'not_found',
      error: 'The GitHub repository or resource was not found, was deleted, or requires private access.',
      status: 404,
      rateLimitRemaining,
    };
  }

  if (response.status === 409) {
    let message = 'GitHub reported a conflict (for example, resource already exists or merge conflict).';
    try {
      const payload = (await response.json()) as { message?: string };
      if (typeof payload?.message === 'string' && payload.message.trim()) {
        message = payload.message.trim().slice(0, 200);
      }
    } catch {
      // Keep default message
    }
    return {
      ok: false,
      code: 'conflict',
      error: message,
      status: 409,
      rateLimitRemaining,
    };
  }

  if (response.status === 422) {
    let message = 'GitHub rejected the request parameters.';
    try {
      const payload = (await response.json()) as { message?: string; errors?: Array<{ message?: string }> };
      const detail = payload?.errors?.[0]?.message;
      if (typeof detail === 'string' && detail.trim()) {
        message = detail.trim().slice(0, 200);
      } else if (typeof payload?.message === 'string' && payload.message.trim()) {
        message = payload.message.trim().slice(0, 200);
      }
    } catch {
      // Keep default message
    }
    return {
      ok: false,
      code: 'validation_failed',
      error: message,
      status: 422,
      rateLimitRemaining,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: 'api_error',
      error: `GitHub API returned status ${response.status}.`,
      status: response.status >= 400 && response.status < 600 ? response.status : 502,
      rateLimitRemaining,
    };
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/vnd.github.raw') || contentType.startsWith('text/')) {
    const text = await response.text();
    return {
      ok: true,
      notModified: false,
      status: response.status,
      data: text as unknown as T,
      etag,
      rateLimitRemaining,
      rateLimitReset,
      linkHeader,
    };
  }

  try {
    const data = (await response.json()) as T;
    return {
      ok: true,
      notModified: false,
      status: response.status,
      data,
      etag,
      rateLimitRemaining,
      rateLimitReset,
      linkHeader,
    };
  } catch {
    return {
      ok: false,
      code: 'api_error',
      error: 'GitHub returned an unreadable response.',
      status: 502,
      rateLimitRemaining,
    };
  }
}

/**
 * Executes a GraphQL query against GitHub's official GraphQL endpoint (used for Projects v2).
 */
export async function githubGraphqlRequest<T = unknown>(
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {},
  options: GithubClientOptions = {},
): Promise<GithubRestResult<T>> {
  const res = await githubRestRequest<{ data?: T; errors?: Array<{ message?: string; type?: string }> }>(
    accessToken,
    '/graphql',
    {
      ...options,
      method: 'POST',
      body: { query, variables },
    },
  );
  if (!res.ok) return res;
  const gqlErrors = res.data?.errors;
  if (Array.isArray(gqlErrors) && gqlErrors.length > 0) {
    const firstMsg = String(gqlErrors[0]?.message ?? 'GitHub GraphQL query failed.');
    const isScope = /insufficient scopes|resource not accessible|INSUFFICIENT_SCOPES/i.test(
      `${firstMsg} ${gqlErrors[0]?.type ?? ''}`,
    );
    return {
      ok: false,
      code: isScope ? 'permission_denied' : 'api_error',
      error: isScope
        ? 'Additional GitHub permissions (read:project) are required to read GitHub Projects v2.'
        : firstMsg.slice(0, 200),
      status: isScope ? 403 : 502,
      rateLimitRemaining: res.rateLimitRemaining,
    };
  }
  return {
    ...res,
    data: (res.data?.data ?? null) as T | null,
  };
}

