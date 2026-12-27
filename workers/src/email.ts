/**
 * Cloudflare Worker email provider & Gmail API OAuth route handler.
 *
 * Security design:
 * - Completely separate from GitHub OAuth (/api/github/callback, oauth_states).
 * - Production callback URI is pinned to:
 *   https://<your-api-domain>/api/email/gmail/oauth/callback (or GMAIL_REDIRECT_URI)
 * - No preview/local callback support, no D1 token storage, no migration 0017,
 *   and no GMAIL_TOKEN_ENCRYPTION_KEY.
 * - Admin-only OAuth initiation using existing requireAuth() + platform_role === 'admin'
 *   (non-demo active account).
 * - Short-lived AES-256-GCM sealed HttpOnly; Secure; SameSite=Lax state cookie
 *   binds state, PKCE code_verifier, nonce, expiry, redirect URI, and admin user ID.
 * - Callback re-verifies the admin account live in D1, consumes the nonce to block
 *   same-isolate replay, clears the cookie immediately, and renders a zero-JS
 *   no-store / no-referrer operator handoff page with no tokens in URLs or logs.
 */
import {
  GMAIL_LAUNCH_TICKET_TTL_SECONDS,
  GMAIL_SEND_SCOPE,
  PRODUCTION_GMAIL_CALLBACK_URI,
  PRODUCTION_GMAIL_LAUNCH_URI,
  buildGmailAuthorizationUrl,
  buildPasswordResetEmail,
  buildPkceChallengeS256,
  buildVerificationEmail,
  constantTimeEqual,
  exchangeGmailAuthCode,
  generateOpaqueToken,
  getEmailProviderHealth,
  renderGmailOAuthOperatorPage,
  resolveEmailConfig,
  sealGmailOAuthLaunchTicket,
  sealGmailOAuthState,
  sendEmailWithRetry,
  sha256Hex,
  unsealGmailOAuthLaunchTicket,
  unsealGmailOAuthState,
  type EmailSendOptions,
} from '../../src/lib/email.ts';
import { forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema } from '../../src/lib/validation.ts';
import { NON_ENUMERATING_RESET_MESSAGE } from '../../src/lib/phase5.ts';
import { hashPassword } from './crypto.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;

export const GMAIL_OAUTH_COOKIE_NAME = 'draftwork_gmail_oauth_state';
const GMAIL_OAUTH_COOKIE_PATH = '/api/email/gmail/oauth/callback';
const GMAIL_OAUTH_TTL_SECONDS = 600; // 10 minutes
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CONSUMED_NONCES = 500;
const MAX_EMAIL_QUOTA_KEYS = 2000;
const EMAIL_TARGET_LIMIT_PER_HOUR = 3;
const EMAIL_TARGET_WINDOW_MS = 60 * 60 * 1000;

const consumedNonces = new Set<string>();
const emailTargetBuckets = new Map<string, number[]>();

export function resetGmailOAuthStateForTests(): void {
  consumedNonces.clear();
  emailTargetBuckets.clear();
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table|no such column/i.test(msg);
}

function checkTargetEmailRateLimit(bucketKey: string, nowMs = Date.now()): boolean {
  const cutoff = nowMs - EMAIL_TARGET_WINDOW_MS;
  let timestamps = emailTargetBuckets.get(bucketKey);
  if (!timestamps) {
    if (emailTargetBuckets.size >= MAX_EMAIL_QUOTA_KEYS) {
      const oldestKey = emailTargetBuckets.keys().next().value;
      if (oldestKey !== undefined) emailTargetBuckets.delete(oldestKey);
    }
    timestamps = [];
    emailTargetBuckets.set(bucketKey, timestamps);
  }
  const active = timestamps.filter((ts) => ts > cutoff);
  if (active.length >= EMAIL_TARGET_LIMIT_PER_HOUR) {
    emailTargetBuckets.set(bucketKey, active);
    return false;
  }
  active.push(nowMs);
  emailTargetBuckets.set(bucketKey, active);
  return true;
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

function buildOAuthStateCookie(value: string): string {
  return `${GMAIL_OAUTH_COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Lax; Path=${GMAIL_OAUTH_COOKIE_PATH}; Max-Age=${GMAIL_OAUTH_TTL_SECONDS}`;
}

function buildClearOAuthStateCookie(): string {
  return `${GMAIL_OAUTH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=${GMAIL_OAUTH_COOKIE_PATH}; Max-Age=0`;
}

function operatorHtmlResponse(html: string, status: number, clearCookie = true): Response {
  const headers = new Headers();
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store, no-cache, must-revalidate, private');
  headers.set('pragma', 'no-cache');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('x-robots-tag', 'noindex, nofollow');
  headers.set(
    'content-security-policy',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  if (clearCookie) {
    headers.append('set-cookie', buildClearOAuthStateCookie());
  }
  return new Response(html, { status, headers });
}

function rememberConsumedNonce(nonce: string): void {
  if (consumedNonces.size >= MAX_CONSUMED_NONCES) {
    const oldest = consumedNonces.values().next().value;
    if (oldest !== undefined) consumedNonces.delete(oldest);
  }
  consumedNonces.add(nonce);
}

export async function handleEmailWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  options: EmailSendOptions = {},
): Promise<Response | null> {
  // Public non-secret email provider status
  if (pathname === '/api/email/status' && method === 'GET') {
    return jsonResponse(getEmailProviderHealth(env), 200, request, env, { noStore: true });
  }

  // Admin-only Gmail OAuth initiation (production callback only)
  if (pathname === '/api/email/gmail/oauth/start' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.is_demo === 1 || auth.user.deactivated_at || auth.user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator access is required.' }, 403, request, env, { noStore: true });
    }
    const clientId = env.GMAIL_CLIENT_ID?.trim();
    const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return jsonResponse(
        {
          error: 'GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET must be configured on the Worker before initiating OAuth.',
          status: 'unconfigured',
        },
        501,
        request,
        env,
        { noStore: true },
      );
    }
    const configuredRedirect = (env.GMAIL_REDIRECT_URI ?? PRODUCTION_GMAIL_CALLBACK_URI).trim();
    if (configuredRedirect !== PRODUCTION_GMAIL_CALLBACK_URI) {
      return jsonResponse(
        {
          error: `GMAIL_REDIRECT_URI must equal the exact approved production callback (${PRODUCTION_GMAIL_CALLBACK_URI}).`,
          status: 'invalid_redirect_uri',
        },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const nowMs = options.nowMs?.() ?? Date.now();
    const launchCreatedAtIso = new Date(nowMs).toISOString();
    const launchExpMs = nowMs + GMAIL_LAUNCH_TICKET_TTL_SECONDS * 1000;
    const launchExpiresAtIso = new Date(launchExpMs).toISOString();
    const launchNonce = generateOpaqueToken(32);
    const launchNonceHash = await sha256Hex(launchNonce);

    try {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM gmail_oauth_launch_tickets WHERE expires_at <= ?').bind(launchCreatedAtIso),
        env.DB.prepare(
          `INSERT INTO gmail_oauth_launch_tickets (nonce_hash, admin_user_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, NULL, ?)`,
        ).bind(launchNonceHash, auth.user.id, launchExpiresAtIso, launchCreatedAtIso),
      ]);
    } catch (err) {
      if (isMissingTableError(err)) {
        return jsonResponse(
          {
            error:
              'Gmail OAuth launch requires additive D1 migration 0018_gmail_oauth_launch_tickets.sql, which has not been applied to this database yet.',
            status: 'migration_pending',
          },
          501,
          request,
          env,
          { noStore: true },
        );
      }
      throw err;
    }

    const launchTicket = await sealGmailOAuthLaunchTicket(
      {
        nonce: launchNonce,
        adminUserId: auth.user.id,
        exp: launchExpMs,
        redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      },
      clientSecret,
    );
    const launchUrl = `${PRODUCTION_GMAIL_LAUNCH_URI}?ticket=${encodeURIComponent(launchTicket)}`;

    const state = generateOpaqueToken(32);
    const codeVerifier = generateOpaqueToken(32);
    const codeChallenge = await buildPkceChallengeS256(codeVerifier);
    const stateHash = await sha256Hex(state);
    const nonce = generateOpaqueToken(16);
    const exp = nowMs + GMAIL_OAUTH_TTL_SECONDS * 1000;

    const sealed = await sealGmailOAuthState(
      {
        stateHash,
        codeVerifier,
        adminUserId: auth.user.id,
        nonce,
        exp,
        redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      },
      clientSecret,
    );

    const authorizationUrl = buildGmailAuthorizationUrl({
      clientId,
      redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      state,
      codeChallenge,
      loginHint: env.EMAIL_FROM_ADDRESS?.trim() || undefined,
    });

    return jsonResponse(
      {
        launchUrl,
        launchExpiresInSeconds: GMAIL_LAUNCH_TICKET_TTL_SECONDS,
        authorizationUrl,
        redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
        scope: GMAIL_SEND_SCOPE,
        expiresInSeconds: GMAIL_OAUTH_TTL_SECONDS,
        instructions:
          'Navigate this browser to launchUrl within 60 seconds to set the first-party OAuth state cookie and begin Google consent. The resulting refresh token is shown once in a no-store operator page for manual storage in GMAIL_REFRESH_TOKEN.',
      },
      200,
      request,
      env,
      {
        noStore: true,
        setCookie: buildOAuthStateCookie(sealed),
        extraHeaders: { 'referrer-policy': 'no-referrer' },
      },
    );
  }

  // First-party Gmail OAuth launch endpoint (consumes single-use D1 ticket, sets HttpOnly state cookie, 302 to Google)
  if (pathname === '/api/email/gmail/oauth/launch' && method === 'GET') {
    const clientId = env.GMAIL_CLIENT_ID?.trim();
    const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Gmail OAuth not configured',
          message: 'Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET on the Worker before launching OAuth.',
        }),
        501,
        false,
      );
    }
    const configuredRedirect = (env.GMAIL_REDIRECT_URI ?? PRODUCTION_GMAIL_CALLBACK_URI).trim();
    if (configuredRedirect !== PRODUCTION_GMAIL_CALLBACK_URI) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Invalid redirect URI',
          message: 'The configured Gmail OAuth redirect URI does not match the approved production Worker callback.',
        }),
        400,
        false,
      );
    }

    const url = new URL(request.url);
    const ticket = url.searchParams.get('ticket')?.trim() ?? '';
    const unsealed = await unsealGmailOAuthLaunchTicket(ticket, clientSecret);
    if (!unsealed || unsealed.redirectUri !== PRODUCTION_GMAIL_CALLBACK_URI) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Invalid launch ticket',
          message: 'This Gmail authorization link is invalid or could not be verified. Start again from /admin.',
        }),
        400,
        false,
      );
    }

    const nowMs = options.nowMs?.() ?? Date.now();
    if (nowMs > unsealed.exp) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Launch ticket expired',
          message: 'This Gmail authorization link expired after 60 seconds. Start a new flow from /admin.',
        }),
        400,
        false,
      );
    }

    const nowIso = new Date(nowMs).toISOString();
    const nonceHash = await sha256Hex(unsealed.nonce);
    let consumedChanges = 0;
    try {
      const consumeRes = await env.DB.prepare(
        `UPDATE gmail_oauth_launch_tickets
         SET used_at = ?
         WHERE nonce_hash = ?
           AND admin_user_id = ?
           AND used_at IS NULL
           AND expires_at > ?`,
      )
        .bind(nowIso, nonceHash, unsealed.adminUserId, nowIso)
        .run();
      consumedChanges = Number(consumeRes.meta?.changes ?? 0);
    } catch (err) {
      if (isMissingTableError(err)) {
        return operatorHtmlResponse(
          renderGmailOAuthOperatorPage({
            ok: false,
            title: 'Migration required',
            message: 'Apply additive D1 migration 0018_gmail_oauth_launch_tickets.sql before launching Gmail OAuth.',
          }),
          501,
          false,
        );
      }
      throw err;
    }

    if (consumedChanges !== 1) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Launch ticket unavailable',
          message: 'This Gmail authorization link has already been used or has expired. Start a new flow from /admin.',
        }),
        400,
        false,
      );
    }

    // Re-verify active, non-demo administrator privileges live in D1 right before redirecting to Google
    const adminRow = await env.DB.prepare(
      'SELECT id, platform_role, is_demo, deactivated_at FROM users WHERE id = ?',
    )
      .bind(unsealed.adminUserId)
      .first<{ id: string; platform_role: string; is_demo: number; deactivated_at: string | null }>();
    if (!adminRow || adminRow.is_demo === 1 || adminRow.deactivated_at || adminRow.platform_role !== 'admin') {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Administrator access required',
          message: 'The authorizing account no longer has active administrator privileges.',
        }),
        403,
        false,
      );
    }

    const state = generateOpaqueToken(32);
    const codeVerifier = generateOpaqueToken(32);
    const codeChallenge = await buildPkceChallengeS256(codeVerifier);
    const stateHash = await sha256Hex(state);
    const cookieNonce = generateOpaqueToken(16);
    const cookieExp = nowMs + GMAIL_OAUTH_TTL_SECONDS * 1000;

    const sealedCookie = await sealGmailOAuthState(
      {
        stateHash,
        codeVerifier,
        adminUserId: adminRow.id,
        nonce: cookieNonce,
        exp: cookieExp,
        redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      },
      clientSecret,
    );

    const authorizationUrl = buildGmailAuthorizationUrl({
      clientId,
      redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      state,
      codeChallenge,
      loginHint: env.EMAIL_FROM_ADDRESS?.trim() || undefined,
    });

    const headers = new Headers();
    headers.set('location', authorizationUrl);
    headers.set('cache-control', 'no-store, no-cache, must-revalidate, private');
    headers.set('pragma', 'no-cache');
    headers.set('referrer-policy', 'no-referrer');
    headers.set('x-content-type-options', 'nosniff');
    headers.set('x-frame-options', 'DENY');
    headers.set('x-robots-tag', 'noindex, nofollow');
    headers.append('set-cookie', buildOAuthStateCookie(sealedCookie));
    return new Response(null, { status: 302, headers });
  }

  // Dedicated production Gmail OAuth callback (never touches GitHub OAuth)
  if (pathname === '/api/email/gmail/oauth/callback' && method === 'GET') {
    const clientId = env.GMAIL_CLIENT_ID?.trim();
    const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Gmail OAuth not configured',
          message: 'Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET on the Worker before using this callback.',
        }),
        501,
      );
    }

    const url = new URL(request.url);
    const oauthError = url.searchParams.get('error');
    if (oauthError) {
      const safeErr = oauthError.replace(/[^a-z0-9_.-]/gi, '') || 'access_denied';
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Gmail authorization cancelled',
          message: `Google returned an error (${safeErr}). No refresh token was issued.`,
        }),
        400,
      );
    }

    const stateParam = url.searchParams.get('state')?.trim() ?? '';
    const codeParam = url.searchParams.get('code')?.trim() ?? '';
    const sealedCookie = readNamedCookie(request, GMAIL_OAUTH_COOKIE_NAME);
    if (!sealedCookie || !stateParam || !codeParam) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Invalid OAuth callback',
          message: 'Missing OAuth state cookie, state parameter, or authorization code. Start again from the admin endpoint.',
        }),
        400,
      );
    }

    const unsealed = await unsealGmailOAuthState(sealedCookie, clientSecret);
    if (!unsealed) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Invalid OAuth state',
          message: 'The OAuth state cookie could not be verified. Start a new authorization flow.',
        }),
        400,
      );
    }
    if (unsealed.redirectUri !== PRODUCTION_GMAIL_CALLBACK_URI) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Redirect URI mismatch',
          message: 'The callback URI does not match the approved production Worker callback.',
        }),
        400,
      );
    }
    if (Date.now() > unsealed.exp) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'OAuth session expired',
          message: 'This authorization request expired after 10 minutes. Start a new flow from the admin endpoint.',
        }),
        400,
      );
    }
    if (consumedNonces.has(unsealed.nonce)) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'OAuth state already used',
          message: 'This authorization state has already been consumed. Start a new flow.',
        }),
        400,
      );
    }
    const incomingStateHash = await sha256Hex(stateParam);
    if (!constantTimeEqual(incomingStateHash, unsealed.stateHash)) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'OAuth state mismatch',
          message: 'State validation failed (possible CSRF attempt). No token exchange was attempted.',
        }),
        403,
      );
    }

    // Re-verify live admin authorization in D1 right at callback time
    const adminRow = await env.DB.prepare(
      'SELECT id, platform_role, is_demo, deactivated_at FROM users WHERE id = ?',
    )
      .bind(unsealed.adminUserId)
      .first<{ id: string; platform_role: string; is_demo: number; deactivated_at: string | null }>();
    if (!adminRow || adminRow.is_demo === 1 || adminRow.deactivated_at || adminRow.platform_role !== 'admin') {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Administrator access required',
          message: 'The authorizing account no longer has active administrator privileges.',
        }),
        403,
      );
    }

    rememberConsumedNonce(unsealed.nonce);

    const exchange = await exchangeGmailAuthCode({
      clientId,
      clientSecret,
      code: codeParam,
      codeVerifier: unsealed.codeVerifier,
      redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });

    if (!exchange.ok) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Token exchange failed',
          message: exchange.error,
        }),
        exchange.status >= 400 && exchange.status < 600 ? exchange.status : 502,
      );
    }

    const grantedScopes = exchange.scope.split(/\s+/).filter(Boolean);
    if (grantedScopes.length > 0 && !grantedScopes.includes(GMAIL_SEND_SCOPE)) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'Required scope not granted',
          message: `Google did not grant ${GMAIL_SEND_SCOPE}. Re-authorize and approve send permission.`,
          grantedScope: exchange.scope,
        }),
        403,
      );
    }

    if (!exchange.refreshToken) {
      return operatorHtmlResponse(
        renderGmailOAuthOperatorPage({
          ok: false,
          title: 'No refresh token returned',
          message:
            'Google did not return an offline refresh token. Remove existing access in your Google Account permissions and re-run the OAuth flow.',
          grantedScope: exchange.scope || GMAIL_SEND_SCOPE,
        }),
        502,
      );
    }

    return operatorHtmlResponse(
      renderGmailOAuthOperatorPage({
        ok: true,
        title: 'Gmail OAuth authorized',
        message:
          'Copy the refresh token below straight into your Cloudflare Worker secret. It is not saved anywhere by Draftwork and will not be shown again.',
        refreshToken: exchange.refreshToken,
        grantedScope: exchange.scope || GMAIL_SEND_SCOPE,
      }),
      200,
    );
  }

  // Forgot password (strictly non-enumerating; uses existing baseline password_reset_tokens from 0002)
  if (pathname === '/api/auth/forgot-password' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = forgotPasswordSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Enter a valid email.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const emailConfig = resolveEmailConfig(env);
    if (!emailConfig.configured) {
      return jsonResponse(
        {
          accepted: true,
          emailDeliveryConfigured: false,
          emailProvider: emailConfig.provider,
          message: 'Password reset flow validated. Transactional email delivery is not configured on this Worker yet.',
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const targetBucket = `reset:${await sha256Hex(normalizedEmail)}`;
    if (!checkTargetEmailRateLimit(targetBucket, options.nowMs?.())) {
      // Non-enumerating: still return 200 without revealing whether the address exists
      return jsonResponse(
        {
          accepted: true,
          emailDeliveryConfigured: true,
          emailProvider: emailConfig.provider,
          message: NON_ENUMERATING_RESET_MESSAGE,
        },
        200,
        request,
        env,
        { noStore: true },
      );
    }

    const userRow = await env.DB.prepare(
      'SELECT id, display_name, email, is_demo, deactivated_at FROM users WHERE LOWER(email) = ?',
    )
      .bind(normalizedEmail)
      .first<{ id: string; display_name: string; email: string; is_demo: number; deactivated_at: string | null }>();

    if (userRow && userRow.is_demo === 0 && !userRow.deactivated_at) {
      const rawToken = generateOpaqueToken(32);
      const tokenHash = await sha256Hex(rawToken);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS).toISOString();

      await env.DB.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`,
      )
        .bind(crypto.randomUUID(), userRow.id, tokenHash, expiresAt, now.toISOString())
        .run();

      const emailContent = buildPasswordResetEmail({
        appPublicUrl: emailConfig.appPublicUrl,
        displayName: userRow.display_name,
        token: rawToken,
        brandName: env.APP_NAME || 'Draftwork',
      });

      const sendResult = await sendEmailWithRetry(
        emailConfig,
        { to: userRow.email, ...emailContent },
        options,
      );

      // Invalidate the unused token if dispatch failed cleanly so stale tokens don't pile up
      if (!sendResult.ok) {
        await env.DB.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').bind(tokenHash).run();
      }
    }

    return jsonResponse(
      {
        accepted: true,
        emailDeliveryConfigured: true,
        emailProvider: emailConfig.provider,
        message: NON_ENUMERATING_RESET_MESSAGE,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // Complete password reset (single-use hashed token, revokes all active sessions)
  if (pathname === '/api/auth/reset-password' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = resetPasswordSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid reset request.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const tokenHash = await sha256Hex(parsed.data.token);
    const tokenRow = await env.DB.prepare(
      `SELECT t.id, t.user_id, t.expires_at, t.used_at, u.is_demo, u.deactivated_at
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`,
    )
      .bind(tokenHash)
      .first<{
        id: string;
        user_id: string;
        expires_at: string;
        used_at: string | null;
        is_demo: number;
        deactivated_at: string | null;
      }>();

    const nowIso = new Date().toISOString();
    if (
      !tokenRow ||
      tokenRow.used_at !== null ||
      tokenRow.expires_at <= nowIso ||
      tokenRow.is_demo === 1 ||
      tokenRow.deactivated_at !== null
    ) {
      return jsonResponse(
        { error: 'This password reset link is invalid or has expired. Request a new link.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const nextHash = await hashPassword(parsed.data.newPassword);
    const results = await env.DB.batch([
      env.DB.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(
        nowIso,
        tokenRow.id,
      ),
      env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND is_demo = 0').bind(
        nextHash,
        nowIso,
        tokenRow.user_id,
      ),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(tokenRow.user_id),
    ]);

    const tokenUpdated = Number(results[0]?.meta?.changes ?? 0);
    if (tokenUpdated === 0) {
      return jsonResponse(
        { error: 'This password reset link has already been used. Request a new link.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    return jsonResponse(
      { ok: true, message: 'Your password has been reset. You can now sign in with your new password.' },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // Request email verification (auth required; uses email_verification_tokens from migration 0007)
  if (pathname === '/api/auth/request-email-verification' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;

    const emailConfig = resolveEmailConfig(env);
    if (!emailConfig.configured) {
      return jsonResponse(
        {
          configured: false,
          provider: emailConfig.provider,
          status: 'email_unconfigured',
          error:
            'Email delivery is not configured yet. Configure Gmail API (EMAIL_PROVIDER=gmail) or Resend (RESEND_API_KEY) before requesting verification emails.',
        },
        501,
        request,
        env,
        { noStore: true },
      );
    }

    if (auth.user.is_demo === 1 || auth.user.deactivated_at) {
      return jsonResponse({ error: 'Verification emails cannot be sent for this account.' }, 403, request, env, {
        noStore: true,
      });
    }
    if (auth.user.email_verified_at) {
      return jsonResponse({ ok: true, alreadyVerified: true, message: 'Your email address is already verified.' }, 200, request, env, {
        noStore: true,
      });
    }

    const userBucket = `verify:${auth.user.id}`;
    if (!checkTargetEmailRateLimit(userBucket, options.nowMs?.())) {
      return jsonResponse(
        { error: 'Too many verification emails requested. Please wait before trying again.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'retry-after': '3600' } },
      );
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + EMAIL_VERIFY_TTL_MS).toISOString();

    try {
      await env.DB.prepare(
        `INSERT INTO email_verification_tokens (id, user_id, purpose, token_hash, expires_at, used_at, created_at)
         VALUES (?, ?, 'verify_email', ?, ?, NULL, ?)`,
      )
        .bind(crypto.randomUUID(), auth.user.id, tokenHash, expiresAt, now.toISOString())
        .run();
    } catch (err) {
      if (isMissingTableError(err)) {
        return jsonResponse(
          {
            error:
              'Email verification token storage requires additive D1 migration 0007_phase4_5_6_platform.sql, which has not been applied to this database yet.',
            status: 'migration_pending',
          },
          501,
          request,
          env,
          { noStore: true },
        );
      }
      throw err;
    }

    const emailContent = buildVerificationEmail({
      appPublicUrl: emailConfig.appPublicUrl,
      displayName: auth.user.display_name,
      token: rawToken,
      brandName: env.APP_NAME || 'Draftwork',
    });

    const sendResult = await sendEmailWithRetry(
      emailConfig,
      { to: auth.user.email, ...emailContent },
      options,
    );

    if (!sendResult.ok) {
      await env.DB.prepare('DELETE FROM email_verification_tokens WHERE token_hash = ?').bind(tokenHash).run();
      return jsonResponse(
        { error: sendResult.error ?? 'Failed to send verification email.', provider: emailConfig.provider },
        502,
        request,
        env,
        { noStore: true },
      );
    }

    return jsonResponse(
      {
        ok: true,
        provider: emailConfig.provider,
        message: 'Verification email sent. Check your inbox and spam folder for the single-use link.',
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // Confirm email verification (single-use hashed token)
  if (pathname === '/api/auth/verify-email' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const parsed = verifyEmailSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message ?? 'Invalid verification request.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const tokenHash = await sha256Hex(parsed.data.token);
    let tokenRow: {
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
      is_demo: number;
      deactivated_at: string | null;
    } | null;

    try {
      tokenRow = await env.DB.prepare(
        `SELECT t.id, t.user_id, t.expires_at, t.used_at, u.is_demo, u.deactivated_at
         FROM email_verification_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ? AND t.purpose = 'verify_email'`,
      )
        .bind(tokenHash)
        .first();
    } catch (err) {
      if (isMissingTableError(err)) {
        return jsonResponse(
          {
            error:
              'Email verification token storage requires additive D1 migration 0007_phase4_5_6_platform.sql, which has not been applied to this database yet.',
            status: 'migration_pending',
          },
          501,
          request,
          env,
          { noStore: true },
        );
      }
      throw err;
    }

    const nowIso = new Date().toISOString();
    if (
      !tokenRow ||
      tokenRow.used_at !== null ||
      tokenRow.expires_at <= nowIso ||
      tokenRow.is_demo === 1 ||
      tokenRow.deactivated_at !== null
    ) {
      return jsonResponse(
        { error: 'This verification link is invalid or has expired. Request a new verification email.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    const results = await env.DB.batch([
      env.DB.prepare('UPDATE email_verification_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(
        nowIso,
        tokenRow.id,
      ),
      env.DB.prepare('UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ? AND is_demo = 0').bind(
        nowIso,
        nowIso,
        tokenRow.user_id,
      ),
    ]);

    if (Number(results[0]?.meta?.changes ?? 0) === 0) {
      return jsonResponse(
        { error: 'This verification link has already been used.' },
        400,
        request,
        env,
        { noStore: true },
      );
    }

    return jsonResponse(
      { ok: true, message: 'Your email address has been verified.' },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  return null;
}
