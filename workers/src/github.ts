/**
 * Cloudflare Worker GitHub OAuth 2.0 account-linking route handler.
 *
 * Implements:
 * - GET    /api/github/status         — Configuration & encryption-key readiness status (no secrets leaked)
 * - GET    /api/github/oauth/start    — Auth-required: creates single-use D1 state + PKCE + browser-nonce cookie
 * - GET    /api/github/oauth/launch   — First-party Worker handoff: sets HttpOnly cookie & 302s to GitHub
 * - GET    /api/github/oauth/callback — Validates/consumes state & cookie, exchanges code, fetches /user, encrypts token
 * - GET    /api/github/connection     — Auth-required: returns linked non-secret profile only
 * - DELETE /api/github/connection     — Auth-required: disconnects account and deletes stored encrypted credentials
 *
 * Completely separate from Gmail OAuth (/api/email/gmail/oauth/*).
 */
import { base64UrlEncode, buildGithubOAuthUrl, generatePkceChallenge, hashOAuthState } from '../../src/lib/phase4.ts';
import { constantTimeEqual } from '../../src/lib/phase5.ts';
import {
  DEFAULT_GITHUB_FRONTEND_URL,
  GITHUB_MIN_SCOPE_STRING,
  GITHUB_MIN_SCOPES,
  PRODUCTION_GITHUB_CALLBACK_URI,
  PRODUCTION_GITHUB_LAUNCH_URI,
  buildLaunchTicketAad,
  buildPkceAad,
  buildTokenAad,
  decryptGithubSecret,
  encryptGithubSecret,
  exchangeGithubOAuthCode,
  fetchGithubAuthenticatedUser,
  isValidGithubEncryptionKey,
} from './githubClient.ts';
import {
  GITHUB_PERMISSION_TIERS,
  evaluateGithubCapabilities,
  parseGrantedScopes,
  resolveRequestedTier,
} from './githubCapabilities.ts';
import { jsonResponse } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

export const GITHUB_OAUTH_NONCE_COOKIE_NAME = 'draftwork_github_oauth_nonce';
const GITHUB_OAUTH_COOKIE_PATH = '/api/github/oauth/callback';
export const GITHUB_OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes
export const GITHUB_OAUTH_LAUNCH_TTL_SECONDS = 60; // 1 minute
const MAX_PARAM_LENGTH = 512;

export interface GithubOAuthRouteOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: () => number;
  frontendUrl?: string;
}

interface LaunchTicketPayload {
  nonce: string;
  state: string;
  stateHash: string;
  userId: string;
  scope?: string;
  exp: number;
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table|no such column/i.test(msg);
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /unique constraint|constraint failed/i.test(msg);
}

function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

function sanitizeReturnPath(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '/settings';
  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\r\n\0]/.test(trimmed) ||
    trimmed.length > 200
  ) {
    return '/settings';
  }
  return trimmed;
}

function resolveFrontendOrigin(env: Env, options?: GithubOAuthRouteOptions): string {
  const candidate = (options?.frontendUrl ?? env.APP_PUBLIC_URL ?? DEFAULT_GITHUB_FRONTEND_URL).trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall back to configured default origin
  }
  return DEFAULT_GITHUB_FRONTEND_URL;
}

function readNamedCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const value = part.slice(idx + 1).trim();
      if (!value) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function buildNonceCookie(nonce: string): string {
  return `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=${encodeURIComponent(nonce)}; HttpOnly; Secure; SameSite=Lax; Path=${GITHUB_OAUTH_COOKIE_PATH}; Max-Age=${GITHUB_OAUTH_STATE_TTL_SECONDS}`;
}

function buildClearNonceCookie(): string {
  return `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=${GITHUB_OAUTH_COOKIE_PATH}; Max-Age=0`;
}

function redirectResponse(
  location: string,
  options?: { setCookie?: string; clearNonceCookie?: boolean },
): Response {
  const headers = new Headers();
  headers.set('location', location);
  headers.set('cache-control', 'no-store');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-content-type-options', 'nosniff');
  if (options?.clearNonceCookie) {
    headers.append('set-cookie', buildClearNonceCookie());
  } else if (options?.setCookie) {
    headers.append('set-cookie', options.setCookie);
  }
  return new Response(null, { status: 302, headers });
}

function buildCallbackRedirectUrl(
  frontendOrigin: string,
  returnPath: string,
  outcome: 'connected' | 'error',
  reason?: string,
): string {
  const safePath = sanitizeReturnPath(returnPath);
  const url = new URL(safePath, frontendOrigin);
  if (url.origin !== frontendOrigin) {
    const fallback = new URL('/settings', frontendOrigin);
    fallback.searchParams.set('github', outcome);
    if (reason) fallback.searchParams.set('reason', reason);
    return fallback.toString();
  }
  url.searchParams.set('github', outcome);
  if (outcome === 'error' && reason) {
    const safeReason = reason.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 64) || 'oauth_failed';
    url.searchParams.set('reason', safeReason);
  } else {
    url.searchParams.delete('reason');
  }
  return url.toString();
}

export function getGithubOAuthStatus(env: Env): {
  configured: boolean;
  oauthReady: boolean;
  encryptionKeyConfigured: boolean;
  redirectUri: string;
  scopes: readonly string[];
  message: string;
} {
  const clientConfigured = Boolean(env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim());
  const encryptionKeyConfigured = isValidGithubEncryptionKey(env.GITHUB_TOKEN_ENCRYPTION_KEY);
  const oauthReady = clientConfigured && encryptionKeyConfigured;

  let message: string;
  if (oauthReady) {
    message = 'GitHub OAuth is configured and ready to connect.';
  } else if (clientConfigured && !encryptionKeyConfigured) {
    message =
      'GitHub OAuth credentials are set, but GITHUB_TOKEN_ENCRYPTION_KEY (32-byte base64 or 64-char hex secret) is missing or invalid.';
  } else {
    message =
      'GitHub OAuth is not configured yet. Set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_TOKEN_ENCRYPTION_KEY via wrangler secret put.';
  }

  return {
    configured: clientConfigured,
    oauthReady,
    encryptionKeyConfigured,
    redirectUri: PRODUCTION_GITHUB_CALLBACK_URI,
    scopes: GITHUB_MIN_SCOPES,
    message,
  };
}

function migrationPendingResponse(request: Request, env: Env): Response {
  return jsonResponse(
    {
      error:
        'GitHub OAuth requires additive D1 migration 0019_github_oauth_connections.sql, which has not been applied yet.',
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

export async function handleGithubWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  options: GithubOAuthRouteOptions = {},
): Promise<Response | null> {
  // 1. GET /api/github/status
  if (pathname === '/api/github/status' && method === 'GET') {
    return jsonResponse(getGithubOAuthStatus(env), 200, request, env, { noStore: true });
  }

  // 2. GET /api/github/oauth/start (authenticated)
  if (pathname === '/api/github/oauth/start' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;

    const status = getGithubOAuthStatus(env);
    if (!status.oauthReady) {
      return jsonResponse(
        {
          configured: status.configured,
          oauthReady: false,
          encryptionKeyConfigured: status.encryptionKeyConfigured,
          status: status.configured ? 'encryption_key_missing' : 'unconfigured',
          error: status.message,
        },
        501,
        request,
        env,
        { noStore: true },
      );
    }

    const clientId = env.GITHUB_CLIENT_ID!.trim();
    const encryptionKey = env.GITHUB_TOKEN_ENCRYPTION_KEY!.trim();
    const reqUrl = new URL(request.url);
    const returnPath = sanitizeReturnPath(reqUrl.searchParams.get('returnPath'));
    const requestedTier = resolveRequestedTier(reqUrl.searchParams.get('tier'));
    const requestedScope = requestedTier.scopeString;

    const nowMs = options.nowMs?.() ?? Date.now();
    const createdAtIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + GITHUB_OAUTH_STATE_TTL_SECONDS * 1000).toISOString();

    const state = generateOpaqueToken(32);
    const stateHash = await hashOAuthState(state);
    const browserNonce = generateOpaqueToken(32);
    const browserNonceHash = await hashOAuthState(browserNonce);
    const codeVerifier = generateOpaqueToken(32);
    const codeChallenge = await generatePkceChallenge(codeVerifier);
    const pkceVerifierEncrypted = await encryptGithubSecret(
      codeVerifier,
      encryptionKey,
      buildPkceAad(auth.user.id, stateHash),
    );

    try {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM github_oauth_transactions WHERE expires_at <= ?').bind(createdAtIso),
        env.DB.prepare(
          `INSERT INTO github_oauth_transactions (
             state_hash, user_id, browser_nonce_hash, pkce_verifier_encrypted,
             return_path, expires_at, used_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        ).bind(
          stateHash,
          auth.user.id,
          browserNonceHash,
          pkceVerifierEncrypted,
          returnPath,
          expiresAtIso,
          createdAtIso,
        ),
      ]);
    } catch (err) {
      if (isMissingTableError(err)) {
        return migrationPendingResponse(request, env);
      }
      throw err;
    }

    const authorizationUrl = buildGithubOAuthUrl({
      clientId,
      redirectUri: PRODUCTION_GITHUB_CALLBACK_URI,
      state,
      codeChallenge,
      scope: requestedScope,
    });

    const ticketPayload: LaunchTicketPayload = {
      nonce: browserNonce,
      state,
      stateHash,
      userId: auth.user.id,
      scope: requestedScope,
      exp: nowMs + GITHUB_OAUTH_LAUNCH_TTL_SECONDS * 1000,
    };
    const sealedTicket = await encryptGithubSecret(
      JSON.stringify(ticketPayload),
      encryptionKey,
      buildLaunchTicketAad(),
    );
    const launchUrl = `${PRODUCTION_GITHUB_LAUNCH_URI}?ticket=${encodeURIComponent(sealedTicket)}`;

    return jsonResponse(
      {
        configured: true,
        oauthReady: true,
        authorizationUrl,
        launchUrl,
        launchExpiresInSeconds: GITHUB_OAUTH_LAUNCH_TTL_SECONDS,
        redirectUri: PRODUCTION_GITHUB_CALLBACK_URI,
        scope: requestedScope,
        tier: requestedTier.id,
        expiresInSeconds: GITHUB_OAUTH_STATE_TTL_SECONDS,
      },
      200,
      request,
      env,
      {
        noStore: true,
        setCookie: buildNonceCookie(browserNonce),
        extraHeaders: { 'referrer-policy': 'no-referrer' },
      },
    );
  }

  // 3. GET /api/github/oauth/launch (first-party Worker handoff so HttpOnly cookie lands on Worker origin)
  if (pathname === '/api/github/oauth/launch' && method === 'GET') {
    const frontendOrigin = resolveFrontendOrigin(env, options);
    const status = getGithubOAuthStatus(env);
    if (!status.oauthReady) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'unconfigured'), {
        clearNonceCookie: true,
      });
    }

    const clientId = env.GITHUB_CLIENT_ID!.trim();
    const encryptionKey = env.GITHUB_TOKEN_ENCRYPTION_KEY!.trim();
    const reqUrl = new URL(request.url);
    const ticket = reqUrl.searchParams.get('ticket')?.trim() ?? '';
    if (!ticket || ticket.length > 2048) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'invalid_launch'), {
        clearNonceCookie: true,
      });
    }

    const decrypted = await decryptGithubSecret(ticket, encryptionKey, buildLaunchTicketAad());
    if (!decrypted) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'invalid_launch'), {
        clearNonceCookie: true,
      });
    }

    let payload: LaunchTicketPayload;
    try {
      const parsed = JSON.parse(decrypted) as Partial<LaunchTicketPayload>;
      if (
        typeof parsed.nonce !== 'string' ||
        typeof parsed.state !== 'string' ||
        typeof parsed.stateHash !== 'string' ||
        typeof parsed.userId !== 'string' ||
        typeof parsed.exp !== 'number'
      ) {
        throw new Error('invalid_ticket');
      }
      payload = parsed as LaunchTicketPayload;
    } catch {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'invalid_launch'), {
        clearNonceCookie: true,
      });
    }

    const nowMs = options.nowMs?.() ?? Date.now();
    if (nowMs > payload.exp) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'launch_expired'), {
        clearNonceCookie: true,
      });
    }

    const computedStateHash = await hashOAuthState(payload.state);
    if (!constantTimeEqual(computedStateHash, payload.stateHash)) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'invalid_launch'), {
        clearNonceCookie: true,
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    let txRow: {
      user_id: string;
      browser_nonce_hash: string;
      pkce_verifier_encrypted: string;
      return_path: string;
      expires_at: string;
      used_at: string | null;
    } | null = null;
    let activeUser: { id: string } | null = null;

    try {
      txRow = await env.DB.prepare(
        `SELECT user_id, browser_nonce_hash, pkce_verifier_encrypted, return_path, expires_at, used_at
         FROM github_oauth_transactions
         WHERE state_hash = ?`,
      )
        .bind(payload.stateHash)
        .first();
      activeUser = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND deactivated_at IS NULL')
        .bind(payload.userId)
        .first<{ id: string }>();
    } catch (err) {
      if (isMissingTableError(err)) {
        return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'migration_pending'), {
          clearNonceCookie: true,
        });
      }
      throw err;
    }

    if (
      !txRow ||
      !activeUser ||
      txRow.user_id !== payload.userId ||
      txRow.used_at !== null ||
      txRow.expires_at <= nowIso
    ) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, txRow?.return_path ?? '/settings', 'error', 'invalid_or_expired_state'),
        { clearNonceCookie: true },
      );
    }

    const nonceHash = await hashOAuthState(payload.nonce);
    if (!constantTimeEqual(nonceHash, txRow.browser_nonce_hash)) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, txRow.return_path, 'error', 'state_mismatch'),
        { clearNonceCookie: true },
      );
    }

    const codeVerifier = await decryptGithubSecret(
      txRow.pkce_verifier_encrypted,
      encryptionKey,
      buildPkceAad(txRow.user_id, payload.stateHash),
    );
    if (!codeVerifier) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, txRow.return_path, 'error', 'invalid_or_expired_state'),
        { clearNonceCookie: true },
      );
    }

    const codeChallenge = await generatePkceChallenge(codeVerifier);
    const authorizationUrl = buildGithubOAuthUrl({
      clientId,
      redirectUri: PRODUCTION_GITHUB_CALLBACK_URI,
      state: payload.state,
      codeChallenge,
      scope: typeof payload.scope === 'string' && payload.scope.trim() ? payload.scope.trim() : GITHUB_MIN_SCOPE_STRING,
    });

    return redirectResponse(authorizationUrl, { setCookie: buildNonceCookie(payload.nonce) });
  }

  // 4. GET /api/github/oauth/callback
  if (pathname === '/api/github/oauth/callback' && method === 'GET') {
    const frontendOrigin = resolveFrontendOrigin(env, options);
    const status = getGithubOAuthStatus(env);
    if (!status.oauthReady) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'unconfigured'), {
        clearNonceCookie: true,
      });
    }

    const reqUrl = new URL(request.url);
    const rawError = reqUrl.searchParams.get('error')?.trim() ?? '';
    const rawState = reqUrl.searchParams.get('state')?.trim() ?? '';
    const rawCode = reqUrl.searchParams.get('code')?.trim() ?? '';
    const cookieNonce = readNamedCookie(request, GITHUB_OAUTH_NONCE_COOKIE_NAME);
    const nowMs = options.nowMs?.() ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Handle user denial / GitHub OAuth error gracefully (still consume valid state if present)
    if (rawError) {
      let safeReturnPath = '/settings';
      if (rawState && rawState.length <= MAX_PARAM_LENGTH) {
        try {
          const stateHash = await hashOAuthState(rawState);
          const existing = await env.DB.prepare(
            'SELECT return_path FROM github_oauth_transactions WHERE state_hash = ?',
          )
            .bind(stateHash)
            .first<{ return_path: string }>();
          if (existing) safeReturnPath = sanitizeReturnPath(existing.return_path);
          await env.DB.prepare(
            'UPDATE github_oauth_transactions SET used_at = ? WHERE state_hash = ? AND used_at IS NULL',
          )
            .bind(nowIso, stateHash)
            .run();
        } catch {
          // Best-effort consumption on denial path
        }
      }
      const normalizedErr = rawError.toLowerCase() === 'access_denied' ? 'access_denied' : 'oauth_denied';
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, safeReturnPath, 'error', normalizedErr), {
        clearNonceCookie: true,
      });
    }

    if (
      !rawState ||
      !rawCode ||
      rawState.length > MAX_PARAM_LENGTH ||
      rawCode.length > MAX_PARAM_LENGTH ||
      !cookieNonce ||
      cookieNonce.length > MAX_PARAM_LENGTH
    ) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'missing_state_or_code'),
        { clearNonceCookie: true },
      );
    }

    const stateHash = await hashOAuthState(rawState);
    let txRow: {
      user_id: string;
      browser_nonce_hash: string;
      pkce_verifier_encrypted: string;
      return_path: string;
      expires_at: string;
      used_at: string | null;
    } | null = null;

    try {
      txRow = await env.DB.prepare(
        `SELECT user_id, browser_nonce_hash, pkce_verifier_encrypted, return_path, expires_at, used_at
         FROM github_oauth_transactions
         WHERE state_hash = ?`,
      )
        .bind(stateHash)
        .first();
    } catch (err) {
      if (isMissingTableError(err)) {
        return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'migration_pending'), {
          clearNonceCookie: true,
        });
      }
      throw err;
    }

    if (!txRow) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, '/settings', 'error', 'invalid_or_expired_state'),
        { clearNonceCookie: true },
      );
    }

    const returnPath = sanitizeReturnPath(txRow.return_path);

    if (txRow.used_at !== null) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'state_reused'), {
        clearNonceCookie: true,
      });
    }

    if (txRow.expires_at <= nowIso) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'state_expired'), {
        clearNonceCookie: true,
      });
    }

    const incomingNonceHash = await hashOAuthState(cookieNonce);
    if (!constantTimeEqual(incomingNonceHash, txRow.browser_nonce_hash)) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'state_mismatch'), {
        clearNonceCookie: true,
      });
    }

    // Atomically consume state (single-use; prevents race/replay even across concurrent callbacks)
    const consumeRes = await env.DB.prepare(
      `UPDATE github_oauth_transactions
       SET used_at = ?
       WHERE state_hash = ? AND used_at IS NULL AND expires_at > ?`,
    )
      .bind(nowIso, stateHash, nowIso)
      .run();
    if (Number(consumeRes.meta?.changes ?? 0) !== 1) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'state_reused'), {
        clearNonceCookie: true,
      });
    }

    // Verify bound Nexwork account still exists and is active
    const userRow = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND deactivated_at IS NULL')
      .bind(txRow.user_id)
      .first<{ id: string }>();
    if (!userRow) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'account_unavailable'), {
        clearNonceCookie: true,
      });
    }

    const encryptionKey = env.GITHUB_TOKEN_ENCRYPTION_KEY!.trim();
    const codeVerifier = await decryptGithubSecret(
      txRow.pkce_verifier_encrypted,
      encryptionKey,
      buildPkceAad(txRow.user_id, stateHash),
    );
    if (!codeVerifier) {
      return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'state_mismatch'), {
        clearNonceCookie: true,
      });
    }

    // Exchange authorization code server-side with PKCE verifier
    const exchange = await exchangeGithubOAuthCode(
      {
        clientId: env.GITHUB_CLIENT_ID!.trim(),
        clientSecret: env.GITHUB_CLIENT_SECRET!.trim(),
        code: rawCode,
        redirectUri: PRODUCTION_GITHUB_CALLBACK_URI,
        codeVerifier,
      },
      { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
    );

    if (!exchange.ok) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', exchange.code),
        { clearNonceCookie: true },
      );
    }

    // Retrieve and sanitize authenticated GitHub user profile
    const profileRes = await fetchGithubAuthenticatedUser(exchange.accessToken, {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
    if (!profileRes.ok) {
      return redirectResponse(
        buildCallbackRedirectUrl(
          frontendOrigin,
          returnPath,
          'error',
          profileRes.code === 'rate_limited' ? 'rate_limited' : 'profile_fetch_failed',
        ),
        { clearNonceCookie: true },
      );
    }

    const profile = profileRes.data;

    // Enforce uniqueness: one GitHub account cannot link to multiple Nexwork users
    const existingCredOwner = await env.DB.prepare(
      'SELECT user_id FROM github_oauth_credentials WHERE github_user_id = ?',
    )
      .bind(profile.githubUserId)
      .first<{ user_id: string }>();
    if (existingCredOwner && existingCredOwner.user_id !== txRow.user_id) {
      return redirectResponse(
        buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'account_already_linked'),
        { clearNonceCookie: true },
      );
    }

    try {
      const existingIdentityOwner = await env.DB.prepare(
        'SELECT user_id FROM github_identities WHERE github_user_id = ?',
      )
        .bind(profile.githubUserId)
        .first<{ user_id: string }>();
      if (existingIdentityOwner && existingIdentityOwner.user_id !== txRow.user_id) {
        return redirectResponse(
          buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'account_already_linked'),
          { clearNonceCookie: true },
        );
      }
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
    }

    const encryptedToken = await encryptGithubSecret(
      exchange.accessToken,
      encryptionKey,
      buildTokenAad(txRow.user_id, profile.githubUserId),
    );
    const linkedAtIso = nowIso;

    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO github_oauth_credentials (
             user_id, github_user_id, github_username, github_url, avatar_url,
             encrypted_access_token, token_key_version, scopes, linked_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             github_user_id = excluded.github_user_id,
             github_username = excluded.github_username,
             github_url = excluded.github_url,
             avatar_url = excluded.avatar_url,
             encrypted_access_token = excluded.encrypted_access_token,
             token_key_version = excluded.token_key_version,
             scopes = excluded.scopes,
             updated_at = excluded.updated_at`,
        ).bind(
          txRow.user_id,
          profile.githubUserId,
          profile.login,
          profile.profileUrl,
          profile.avatarUrl,
          encryptedToken,
          exchange.scope,
          linkedAtIso,
          nowIso,
        ),
        env.DB.prepare(
          `INSERT INTO github_identities (
             id, user_id, github_user_id, github_username, github_url, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             github_user_id = excluded.github_user_id,
             github_username = excluded.github_username,
             github_url = excluded.github_url,
             updated_at = excluded.updated_at`,
        ).bind(
          `ghi-${crypto.randomUUID()}`,
          txRow.user_id,
          profile.githubUserId,
          profile.login,
          profile.profileUrl,
          linkedAtIso,
          nowIso,
        ),
      ]);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return redirectResponse(
          buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'account_already_linked'),
          { clearNonceCookie: true },
        );
      }
      if (isMissingTableError(err)) {
        return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'error', 'migration_pending'), {
          clearNonceCookie: true,
        });
      }
      throw err;
    }

    return redirectResponse(buildCallbackRedirectUrl(frontendOrigin, returnPath, 'connected'), {
      clearNonceCookie: true,
    });
  }

  // 5. GET / DELETE /api/github/connection (authenticated)
  if (pathname === '/api/github/connection' && (method === 'GET' || method === 'DELETE')) {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const status = getGithubOAuthStatus(env);

    if (method === 'GET') {
      let credMissing = false;
      try {
        const credRow = await env.DB.prepare(
          `SELECT github_user_id, github_username, github_url, avatar_url, scopes, linked_at, updated_at
           FROM github_oauth_credentials
           WHERE user_id = ?`,
        )
          .bind(auth.user.id)
          .first<{
            github_user_id: string;
            github_username: string;
            github_url: string;
            avatar_url: string | null;
            scopes: string;
            linked_at: string;
            updated_at: string;
          }>();
        if (credRow) {
          return jsonResponse(
            {
              configured: status.configured,
              oauthReady: status.oauthReady,
              account: {
                githubUserId: credRow.github_user_id,
                login: credRow.github_username,
                profileUrl: credRow.github_url,
                avatarUrl: credRow.avatar_url ?? null,
                scopes: credRow.scopes,
                grantedScopes: Array.from(parseGrantedScopes(credRow.scopes)),
                linkedAt: credRow.linked_at,
                updatedAt: credRow.updated_at,
                hasToken: true,
              },
              capabilities: evaluateGithubCapabilities(credRow.scopes, true),
              tiers: Object.values(GITHUB_PERMISSION_TIERS),
            },
            200,
            request,
            env,
            { noStore: true },
          );
        }
      } catch (err) {
        if (isMissingTableError(err)) {
          credMissing = true;
        } else {
          throw err;
        }
      }

      // Compatibility read from non-secret github_identities mirror (0017)
      try {
        const row = await env.DB.prepare(
          'SELECT github_username, github_url, created_at FROM github_identities WHERE user_id = ?',
        )
          .bind(auth.user.id)
          .first<{ github_username: string; github_url: string; created_at: string }>();
        if (row) {
          return jsonResponse(
            {
              configured: status.configured,
              oauthReady: status.oauthReady,
              account: {
                login: row.github_username,
                profileUrl: row.github_url,
                avatarUrl: null,
                scopes: '',
                linkedAt: row.created_at,
                hasToken: false,
              },
            },
            200,
            request,
            env,
            { noStore: true },
          );
        }
        return jsonResponse(
          {
            configured: status.configured,
            oauthReady: status.oauthReady,
            account: null,
            ...(credMissing ? { migrationPending: '0019_github_oauth_connections.sql' } : {}),
          },
          200,
          request,
          env,
          { noStore: true },
        );
      } catch (err) {
        if (isMissingTableError(err)) {
          return jsonResponse(
            {
              configured: status.configured,
              oauthReady: status.oauthReady,
              account: null,
              migrationPending: '0017_github_account_linking.sql',
            },
            200,
            request,
            env,
            { noStore: true },
          );
        }
        throw err;
      }
    }

    // DELETE: remove stored encrypted token credentials AND identity mirror
    let unlinked = false;
    let bothMissing = true;

    try {
      const credDel = await env.DB.prepare('DELETE FROM github_oauth_credentials WHERE user_id = ?')
        .bind(auth.user.id)
        .run();
      bothMissing = false;
      if (Number(credDel.meta?.changes ?? 0) > 0) unlinked = true;
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
    }

    try {
      const idDel = await env.DB.prepare('DELETE FROM github_identities WHERE user_id = ?')
        .bind(auth.user.id)
        .run();
      bothMissing = false;
      if (Number(idDel.meta?.changes ?? 0) > 0) unlinked = true;
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
    }

    if (bothMissing) {
      return jsonResponse(
        {
          error:
            'This feature requires additive D1 migration 0017_github_account_linking.sql or 0019_github_oauth_connections.sql, which has not been applied to this database yet.',
          status: 'migration_pending',
        },
        501,
        request,
        env,
        { noStore: true },
      );
    }

    return jsonResponse({ ok: true, unlinked }, 200, request, env, { noStore: true });
  }

  return null;
}
