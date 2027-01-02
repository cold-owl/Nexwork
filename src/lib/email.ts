/**
 * Shared provider-independent transactional email & Gmail API (HTTPS) module.
 *
 * Uses strictly Web-standard APIs (Web Crypto, Fetch, URL, TextEncoder) so the
 * exact same module runs on Cloudflare Workers and Node.js / Express without
 * needing nodejs_compat or SMTP.
 *
 * Security guarantees:
 * - Minimal OAuth scope: https://www.googleapis.com/auth/gmail.send only.
 * - Production callback URI is pinned to the dedicated Worker Gmail route
 *   (completely separate from GitHub OAuth /api/github/callback).
 * - Never logs, returns, or embeds secrets, access tokens, or refresh tokens
 *   in URLs, frontend payloads, or ordinary error messages.
 * - Strict CRLF stripping and address validation prevent email header injection.
 * - Resend remains preserved as a first-class provider behind the same interface.
 */

import { ResponseBodyTooLargeError, fetchResponseWithTimeout } from './boundedFetch';

export const MAX_EMAIL_PROVIDER_RESPONSE_BYTES = 1024 * 1024;
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const PRODUCTION_GMAIL_CALLBACK_URI =
  'https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/callback';
export const PRODUCTION_GMAIL_LAUNCH_URI =
  'https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/launch';
export const GMAIL_LAUNCH_TICKET_TTL_SECONDS = 60;
export const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GMAIL_SEND_API_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
export const RESEND_SEND_API_URL = 'https://api.resend.com/emails';
export const DEFAULT_APP_PUBLIC_URL = 'https://draftwork-ewr.pages.dev';
export const DEFAULT_EMAIL_FROM_NAME = 'Draftwork';
export const DEFAULT_EMAIL_FROM_FALLBACK = 'noreply@draftwork.dev';

export type EmailProviderName = 'gmail' | 'resend' | 'none';

export interface EmailEnv {
  EMAIL_PROVIDER?: string;
  EMAIL_FROM_ADDRESS?: string;
  EMAIL_FROM_NAME?: string;
  APP_PUBLIC_URL?: string;
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REDIRECT_URI?: string;
  GMAIL_REFRESH_TOKEN?: string;
  RESEND_API_KEY?: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
}

export interface EmailSendResult {
  ok: boolean;
  provider: EmailProviderName;
  messageId?: string;
  status?: number;
  retryable?: boolean;
  error?: string;
}

export interface EmailProviderHealth {
  configured: boolean;
  provider: EmailProviderName;
  senderConfigured: boolean;
  oauthClientConfigured: boolean;
  refreshTokenConfigured: boolean;
  resendConfigured: boolean;
  requestedScope: string;
  callbackUri: string;
  testingModeNote: string;
  message: string;
}

export interface ResolvedEmailConfig {
  provider: EmailProviderName;
  configured: boolean;
  fromAddress: string;
  fromName: string;
  appPublicUrl: string;
  gmail?: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    refreshToken: string;
  };
  resend?: {
    apiKey: string;
  };
  error?: string;
}

export interface EmailSendOptions {
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  maxRetries?: number;
  nowMs?: () => number;
}

const EMAIL_ADDRESS_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

// Bounded per-isolate access-token cache (in memory only, keyed by SHA-256 of clientId+refreshToken)
const MAX_TOKEN_CACHE_ENTRIES = 8;
const accessTokenCache = new Map<string, { accessToken: string; expiresAtMs: number }>();

export function resetEmailTokenCacheForTests(): void {
  accessTokenCache.clear();
}

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

export function isValidEmailAddress(email: string): boolean {
  const cleaned = email.trim();
  if (!cleaned || cleaned.length > 254) return false;
  if (/[\r\n\0<>]/.test(cleaned)) return false;
  return EMAIL_ADDRESS_RE.test(cleaned);
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function base64EncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64DecodeBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  return base64EncodeBytes(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecodeBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const full = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  return base64DecodeBytes(full);
}

function wrapBase64Lines(b64: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\r\n');
}

export function encodeMimeHeaderUtf8(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (!clean) return '';
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const encoded = base64EncodeBytes(new TextEncoder().encode(clean));
  return `=?UTF-8?B?${encoded}?=`;
}

function formatFromHeader(fromName: string, fromAddress: string): string {
  const safeAddr = sanitizeHeaderValue(fromAddress);
  const safeName = sanitizeHeaderValue(fromName).replace(/"/g, '');
  if (!safeName) return safeAddr;
  if (/^[\x20-\x7E]*$/.test(safeName)) {
    return `"${safeName}" <${safeAddr}>`;
  }
  return `${encodeMimeHeaderUtf8(safeName)} <${safeAddr}>`;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncodeBytes(bytes);
}

export async function buildPkceChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncodeBytes(new Uint8Array(digest));
}

export function resolveSafeAppPublicUrl(raw?: string): string {
  const candidate = (raw ?? '').trim();
  if (!candidate) return DEFAULT_APP_PUBLIC_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DEFAULT_APP_PUBLIC_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_APP_PUBLIC_URL;
  }
}

export function resolveEmailConfig(env: EmailEnv): ResolvedEmailConfig {
  const requested = (env.EMAIL_PROVIDER ?? '').trim().toLowerCase();
  const fromName = sanitizeHeaderValue(env.EMAIL_FROM_NAME || DEFAULT_EMAIL_FROM_NAME) || DEFAULT_EMAIL_FROM_NAME;
  const rawFrom = (env.EMAIL_FROM_ADDRESS ?? '').trim();
  const hasValidSender = isValidEmailAddress(rawFrom);
  const appPublicUrl = resolveSafeAppPublicUrl(env.APP_PUBLIC_URL);

  const clientId = (env.GMAIL_CLIENT_ID ?? '').trim();
  const clientSecret = (env.GMAIL_CLIENT_SECRET ?? '').trim();
  const refreshToken = (env.GMAIL_REFRESH_TOKEN ?? '').trim();
  const redirectUri = (env.GMAIL_REDIRECT_URI ?? PRODUCTION_GMAIL_CALLBACK_URI).trim();
  const resendApiKey = (env.RESEND_API_KEY ?? '').trim();

  const gmailReady = Boolean(clientId && clientSecret && refreshToken && hasValidSender);
  const resendReady = Boolean(resendApiKey);

  if (requested === 'gmail') {
    if (!gmailReady) {
      const missing: string[] = [];
      if (!clientId) missing.push('GMAIL_CLIENT_ID');
      if (!clientSecret) missing.push('GMAIL_CLIENT_SECRET');
      if (!refreshToken) missing.push('GMAIL_REFRESH_TOKEN');
      if (!hasValidSender) missing.push('EMAIL_FROM_ADDRESS');
      return {
        provider: 'gmail',
        configured: false,
        fromAddress: hasValidSender ? rawFrom : '',
        fromName,
        appPublicUrl,
        error: `Gmail email provider is selected but missing: ${missing.join(', ')}.`,
      };
    }
    return {
      provider: 'gmail',
      configured: true,
      fromAddress: rawFrom,
      fromName,
      appPublicUrl,
      gmail: { clientId, clientSecret, redirectUri, refreshToken },
    };
  }

  if (requested === 'resend') {
    if (!resendReady) {
      return {
        provider: 'resend',
        configured: false,
        fromAddress: hasValidSender ? rawFrom : '',
        fromName,
        appPublicUrl,
        error: 'Resend email provider is selected but RESEND_API_KEY is missing.',
      };
    }
    return {
      provider: 'resend',
      configured: true,
      fromAddress: hasValidSender ? rawFrom : DEFAULT_EMAIL_FROM_FALLBACK,
      fromName,
      appPublicUrl,
      resend: { apiKey: resendApiKey },
    };
  }

  if (requested && requested !== 'none') {
    return {
      provider: 'none',
      configured: false,
      fromAddress: hasValidSender ? rawFrom : '',
      fromName,
      appPublicUrl,
      error: `Unsupported EMAIL_PROVIDER value "${sanitizeHeaderValue(requested)}". Use "gmail" or "resend".`,
    };
  }

  // Auto-detect when EMAIL_PROVIDER is unset
  if (gmailReady) {
    return {
      provider: 'gmail',
      configured: true,
      fromAddress: rawFrom,
      fromName,
      appPublicUrl,
      gmail: { clientId, clientSecret, redirectUri, refreshToken },
    };
  }

  if (resendReady) {
    return {
      provider: 'resend',
      configured: true,
      fromAddress: hasValidSender ? rawFrom : DEFAULT_EMAIL_FROM_FALLBACK,
      fromName,
      appPublicUrl,
      resend: { apiKey: resendApiKey },
    };
  }

  return {
    provider: 'none',
    configured: false,
    fromAddress: hasValidSender ? rawFrom : '',
    fromName,
    appPublicUrl,
  };
}

export function getEmailProviderHealth(env: EmailEnv): EmailProviderHealth {
  const cfg = resolveEmailConfig(env);
  const oauthClientConfigured = Boolean(env.GMAIL_CLIENT_ID?.trim() && env.GMAIL_CLIENT_SECRET?.trim());
  const refreshTokenConfigured = Boolean(env.GMAIL_REFRESH_TOKEN?.trim());
  const resendConfigured = Boolean(env.RESEND_API_KEY?.trim());
  const senderConfigured = isValidEmailAddress(env.EMAIL_FROM_ADDRESS ?? '');

  let message = 'No transactional email provider is configured yet.';
  if (cfg.configured && cfg.provider === 'gmail') {
    message = 'Gmail API email provider is configured (HTTPS gmail.send scope).';
  } else if (cfg.configured && cfg.provider === 'resend') {
    message = 'Resend transactional email provider is configured.';
  } else if (cfg.error) {
    message = cfg.error;
  } else if (oauthClientConfigured && !refreshTokenConfigured) {
    message =
      'Gmail OAuth client is configured, awaiting GMAIL_REFRESH_TOKEN. An administrator can run GET /api/email/gmail/oauth/start to authorize gmail.send.';
  }

  return {
    configured: cfg.configured,
    provider: cfg.provider,
    senderConfigured,
    oauthClientConfigured,
    refreshTokenConfigured,
    resendConfigured,
    requestedScope: GMAIL_SEND_SCOPE,
    callbackUri: PRODUCTION_GMAIL_CALLBACK_URI,
    testingModeNote:
      'While the Google Auth Platform app is in Testing mode, refresh tokens expire after 7 days and require re-authorization.',
    message,
  };
}

export function buildGmailAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string;
}): string {
  if (params.redirectUri !== PRODUCTION_GMAIL_CALLBACK_URI) {
    throw new Error('Gmail OAuth redirect URI must match the exact approved production Worker callback.');
  }
  const url = new URL(GOOGLE_OAUTH_AUTH_URL);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GMAIL_SEND_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'false');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (params.loginHint && isValidEmailAddress(params.loginHint)) {
    url.searchParams.set('login_hint', params.loginHint.trim());
  }
  return url.toString();
}

export function buildMimeMessage(input: {
  fromAddress: string;
  fromName?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  messageIdDomain?: string;
  date?: Date;
}): { ok: true; raw: string; encodedRaw: string } | { ok: false; error: string } {
  const fromAddress = input.fromAddress.trim();
  const to = input.to.trim();
  if (!isValidEmailAddress(fromAddress)) {
    return { ok: false, error: 'Invalid sender email address.' };
  }
  if (!isValidEmailAddress(to)) {
    return { ok: false, error: 'Invalid recipient email address.' };
  }
  const replyTo = input.replyTo?.trim();
  if (replyTo && !isValidEmailAddress(replyTo)) {
    return { ok: false, error: 'Invalid reply-to email address.' };
  }

  const subject = encodeMimeHeaderUtf8(input.subject);
  if (!subject) {
    return { ok: false, error: 'Email subject cannot be empty.' };
  }

  const domain = sanitizeHeaderValue(input.messageIdDomain ?? fromAddress.split('@')[1] ?? 'draftwork.dev').replace(
    /[^A-Za-z0-9.-]/g,
    '',
  ) || 'draftwork.dev';
  const boundary = `dw_${generateOpaqueToken(16)}`;
  const dateHeader = (input.date ?? new Date()).toUTCString();
  const messageId = `<${generateOpaqueToken(18)}@${domain}>`;

  const enc = new TextEncoder();
  const textB64 = wrapBase64Lines(base64EncodeBytes(enc.encode(input.text)));
  const htmlB64 = wrapBase64Lines(base64EncodeBytes(enc.encode(input.html)));

  const headers = [
    `From: ${formatFromHeader(input.fromName ?? DEFAULT_EMAIL_FROM_NAME, fromAddress)}`,
    `To: ${sanitizeHeaderValue(to)}`,
    ...(replyTo ? [`Reply-To: ${sanitizeHeaderValue(replyTo)}`] : []),
    `Subject: ${subject}`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    textB64,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    htmlB64,
    '',
    `--${boundary}--`,
    '',
  ];

  const raw = `${headers.join('\r\n')}\r\n\r\n${body.join('\r\n')}`;
  const encodedRaw = base64UrlEncodeBytes(enc.encode(raw));
  return { ok: true, raw, encodedRaw };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  return fetchResponseWithTimeout(fetchImpl, url, init, {
    timeoutMs,
    maxResponseBytes: MAX_EMAIL_PROVIDER_RESPONSE_BYTES,
  });
}

export async function exchangeGmailAuthCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<
  | { ok: true; accessToken: string; refreshToken: string | null; expiresIn: number; scope: string }
  | { ok: false; status: number; error: string }
> {
  if (params.redirectUri !== PRODUCTION_GMAIL_CALLBACK_URI) {
    return { ok: false, status: 400, error: 'Redirect URI mismatch.' };
  }
  const fetchImpl = params.fetchImpl ?? fetch;
  const form = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      GOOGLE_OAUTH_TOKEN_URL,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
      params.timeoutMs ?? 8000,
    );
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
    };
    if (!res.ok || !data.access_token) {
      const codeName = typeof data.error === 'string' ? data.error.replace(/[^a-z0-9_.-]/gi, '') : 'token_exchange_failed';
      return { ok: false, status: res.status || 502, error: `Google token exchange failed (${codeName}).` };
    }
    return {
      ok: true,
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : null,
      expiresIn: typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600,
      scope: typeof data.scope === 'string' ? data.scope : '',
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      error: isAbort ? 'Google token exchange timed out.' : 'Unable to reach Google OAuth token endpoint.',
    };
  }
}

export async function refreshGmailAccessToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: () => number;
}): Promise<{ ok: true; accessToken: string } | { ok: false; status: number; retryable: boolean; error: string }> {
  const now = (params.nowMs ?? Date.now)();
  const cacheKey = await sha256Hex(`${params.clientId}:${params.refreshToken}`);
  if (!params.forceRefresh) {
    const cached = accessTokenCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now + 60_000) {
      return { ok: true, accessToken: cached.accessToken };
    }
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const form = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: 'refresh_token',
  });

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      GOOGLE_OAUTH_TOKEN_URL,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
      params.timeoutMs ?? 8000,
    );
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!res.ok || !data.access_token) {
      const oauthError = typeof data.error === 'string' ? data.error.replace(/[^a-z0-9_.-]/gi, '') : 'refresh_failed';
      const retryable = res.status === 429 || res.status >= 500;
      const hint =
        oauthError === 'invalid_grant'
          ? ' Gmail refresh token may be expired (7-day Testing mode limit) or revoked; re-authorize via the admin OAuth flow.'
          : '';
      return {
        ok: false,
        status: res.status || 502,
        retryable,
        error: `Gmail token refresh failed (${oauthError}).${hint}`,
      };
    }

    const ttlMs = (typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600) * 1000;
    if (accessTokenCache.size >= MAX_TOKEN_CACHE_ENTRIES) {
      const oldestKey = accessTokenCache.keys().next().value;
      if (oldestKey !== undefined) accessTokenCache.delete(oldestKey);
    }
    accessTokenCache.set(cacheKey, { accessToken: data.access_token, expiresAtMs: now + ttlMs });
    return { ok: true, accessToken: data.access_token };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isTooLarge = err instanceof ResponseBodyTooLargeError;
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      retryable: !isTooLarge,
      error: isAbort
        ? 'Gmail token refresh timed out.'
        : isTooLarge
          ? 'Google OAuth returned an oversized token response.'
          : 'Unable to reach Google OAuth token endpoint.',
    };
  }
}

async function sendViaGmailOnce(
  config: ResolvedEmailConfig,
  encodedRaw: string,
  options: EmailSendOptions,
  forceRefresh: boolean,
): Promise<EmailSendResult> {
  if (!config.gmail) {
    return { ok: false, provider: 'gmail', status: 501, retryable: false, error: 'Gmail provider is not configured.' };
  }
  const tokenRes = await refreshGmailAccessToken({
    clientId: config.gmail.clientId,
    clientSecret: config.gmail.clientSecret,
    refreshToken: config.gmail.refreshToken,
    forceRefresh,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    nowMs: options.nowMs,
  });
  if (!tokenRes.ok) {
    return {
      ok: false,
      provider: 'gmail',
      status: tokenRes.status,
      retryable: tokenRes.retryable,
      error: tokenRes.error,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      GMAIL_SEND_API_URL,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokenRes.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ raw: encodedRaw }),
      },
      options.timeoutMs ?? 10_000,
    );
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      const errBody = (await res.json().catch(() => ({}))) as { error?: { status?: string } };
      const reason =
        typeof errBody?.error?.status === 'string'
          ? errBody.error.status.replace(/[^A-Z0-9_]/g, '')
          : `HTTP_${res.status}`;
      return {
        ok: false,
        provider: 'gmail',
        status: res.status,
        retryable,
        error: `Gmail API send failed (${reason}).`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return {
      ok: true,
      provider: 'gmail',
      status: res.status,
      messageId: typeof data.id === 'string' ? data.id : undefined,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isTooLarge = err instanceof ResponseBodyTooLargeError;
    return {
      ok: false,
      provider: 'gmail',
      status: isAbort ? 504 : 502,
      retryable: !isTooLarge,
      error: isAbort
        ? 'Gmail API send timed out.'
        : isTooLarge
          ? 'Gmail API returned an oversized response.'
          : 'Unable to reach Gmail API endpoint.',
    };
  }
}

async function sendViaResendOnce(
  config: ResolvedEmailConfig,
  message: EmailMessage,
  options: EmailSendOptions,
): Promise<EmailSendResult> {
  if (!config.resend) {
    return { ok: false, provider: 'resend', status: 501, retryable: false, error: 'Resend provider is not configured.' };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const from = formatFromHeader(config.fromName, config.fromAddress);
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      RESEND_SEND_API_URL,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.resend.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [message.to.trim()],
          subject: sanitizeHeaderValue(message.subject),
          text: message.text,
          html: message.html,
          ...(message.replyTo ? { reply_to: message.replyTo.trim() } : {}),
        }),
      },
      options.timeoutMs ?? 10_000,
    );
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      return {
        ok: false,
        provider: 'resend',
        status: res.status,
        retryable,
        error: `Resend API send failed (HTTP_${res.status}).`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return {
      ok: true,
      provider: 'resend',
      status: res.status,
      messageId: typeof data.id === 'string' ? data.id : undefined,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isTooLarge = err instanceof ResponseBodyTooLargeError;
    return {
      ok: false,
      provider: 'resend',
      status: isAbort ? 504 : 502,
      retryable: !isTooLarge,
      error: isAbort
        ? 'Resend API send timed out.'
        : isTooLarge
          ? 'Resend API returned an oversized response.'
          : 'Unable to reach Resend API endpoint.',
    };
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function sendEmailWithRetry(
  config: ResolvedEmailConfig,
  message: EmailMessage,
  options: EmailSendOptions = {},
): Promise<EmailSendResult> {
  if (!config.configured || config.provider === 'none') {
    return {
      ok: false,
      provider: config.provider,
      status: 501,
      retryable: false,
      error: config.error ?? 'Transactional email delivery is not configured.',
    };
  }

  const mime = buildMimeMessage({
    fromAddress: config.fromAddress,
    fromName: config.fromName,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
    replyTo: message.replyTo,
  });
  if (!mime.ok) {
    return { ok: false, provider: config.provider, status: 400, retryable: false, error: mime.error };
  }

  const maxRetries = Math.max(0, Math.min(options.maxRetries ?? 2, 3));
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  let refreshedOn401 = false;
  let forceRefreshNext = false;
  let lastResult: EmailSendResult = {
    ok: false,
    provider: config.provider,
    status: 502,
    retryable: false,
    error: 'Email send failed.',
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const forceRefresh = forceRefreshNext;
    forceRefreshNext = false;
    lastResult =
      config.provider === 'gmail'
        ? await sendViaGmailOnce(config, mime.encodedRaw, options, forceRefresh)
        : await sendViaResendOnce(config, message, options);

    if (lastResult.ok) return lastResult;

    // On Gmail 401 (stale cached access token), force a single token refresh immediately
    if (config.provider === 'gmail' && lastResult.status === 401 && !refreshedOn401) {
      refreshedOn401 = true;
      forceRefreshNext = true;
      continue;
    }

    if (!lastResult.retryable || attempt === maxRetries) {
      return lastResult;
    }

    const backoffMs = 250 * Math.pow(2, attempt);
    await sleepImpl(backoffMs);
  }

  return lastResult;
}

export function buildVerificationEmail(params: {
  appPublicUrl: string;
  displayName: string;
  token: string;
  brandName?: string;
}): { subject: string; text: string; html: string } {
  const brand = sanitizeHeaderValue(params.brandName ?? DEFAULT_EMAIL_FROM_NAME) || DEFAULT_EMAIL_FROM_NAME;
  const origin = resolveSafeAppPublicUrl(params.appPublicUrl);
  const link = `${origin}/verify-email?token=${encodeURIComponent(params.token)}`;
  const safeName = escapeHtml(params.displayName || 'there');
  const safeLink = escapeHtml(link);
  const safeBrand = escapeHtml(brand);

  return {
    subject: `Verify your ${brand} email address`,
    text: [
      `Hi ${params.displayName || 'there'},`,
      '',
      `Confirm your email address for ${brand} by opening this link (expires in 24 hours):`,
      link,
      '',
      `If you did not create or request this account verification, you can safely ignore this email.`,
    ].join('\n'),
    html: `<!doctype html>
<html lang="en">
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#111827;line-height:1.5;padding:24px;">
    <h2 style="margin:0 0 12px;font-size:18px;">Verify your ${safeBrand} email</h2>
    <p style="margin:0 0 16px;">Hi ${safeName},</p>
    <p style="margin:0 0 20px;">Confirm your email address for ${safeBrand}. This single-use link expires in 24 hours.</p>
    <p style="margin:0 0 20px;">
      <a href="${safeLink}" style="display:inline-block;padding:10px 18px;background:#111827;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Verify email address</a>
    </p>
    <p style="margin:0 0 8px;font-size:12px;color:#4b5563;">Or paste this link into your browser:</p>
    <p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#374151;">${safeLink}</p>
    <p style="margin:0;font-size:12px;color:#6b7280;">If you did not request this, you can safely ignore this email.</p>
  </body>
</html>`,
  };
}

export function buildPasswordResetEmail(params: {
  appPublicUrl: string;
  displayName: string;
  token: string;
  brandName?: string;
}): { subject: string; text: string; html: string } {
  const brand = sanitizeHeaderValue(params.brandName ?? DEFAULT_EMAIL_FROM_NAME) || DEFAULT_EMAIL_FROM_NAME;
  const origin = resolveSafeAppPublicUrl(params.appPublicUrl);
  const link = `${origin}/reset-password?token=${encodeURIComponent(params.token)}`;
  const safeName = escapeHtml(params.displayName || 'there');
  const safeLink = escapeHtml(link);
  const safeBrand = escapeHtml(brand);

  return {
    subject: `Reset your ${brand} password`,
    text: [
      `Hi ${params.displayName || 'there'},`,
      '',
      `A password reset was requested for your ${brand} account. Open this link to choose a new password (expires in 1 hour):`,
      link,
      '',
      `If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.`,
    ].join('\n'),
    html: `<!doctype html>
<html lang="en">
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#111827;line-height:1.5;padding:24px;">
    <h2 style="margin:0 0 12px;font-size:18px;">Reset your ${safeBrand} password</h2>
    <p style="margin:0 0 16px;">Hi ${safeName},</p>
    <p style="margin:0 0 20px;">A password reset was requested for your ${safeBrand} account. This single-use link expires in 1 hour.</p>
    <p style="margin:0 0 20px;">
      <a href="${safeLink}" style="display:inline-block;padding:10px 18px;background:#111827;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Reset password</a>
    </p>
    <p style="margin:0 0 8px;font-size:12px;color:#4b5563;">Or paste this link into your browser:</p>
    <p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#374151;">${safeLink}</p>
    <p style="margin:0;font-size:12px;color:#6b7280;">If you did not request this, you can safely ignore this email and your password will stay unchanged.</p>
  </body>
</html>`,
  };
}

// ---------------------------------------------------------------------------
// Authenticated AES-256-GCM envelope for the temporary HttpOnly OAuth state cookie
// Derived from GMAIL_CLIENT_SECRET — zero D1 storage and zero extra secrets needed.
// ---------------------------------------------------------------------------

export interface SealedGmailOAuthState {
  stateHash: string;
  codeVerifier: string;
  adminUserId: string;
  nonce: string;
  exp: number;
  redirectUri: string;
}

async function deriveAesKeyFromSecret(clientSecret: string): Promise<CryptoKey> {
  const material = new TextEncoder().encode(`draftwork-gmail-oauth-cookie-v1:${clientSecret}`);
  const hash = await crypto.subtle.digest('SHA-256', material);
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sealGmailOAuthState(payload: SealedGmailOAuthState, clientSecret: string): Promise<string> {
  const key = await deriveAesKeyFromSecret(clientSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return base64UrlEncodeBytes(combined);
}

export async function unsealGmailOAuthState(
  sealed: string,
  clientSecret: string,
): Promise<SealedGmailOAuthState | null> {
  try {
    const combined = base64UrlDecodeBytes(sealed);
    if (combined.length <= 28) return null;
    const iv = new Uint8Array(combined.subarray(0, 12));
    const ciphertext = new Uint8Array(combined.subarray(12));
    const key = await deriveAesKeyFromSecret(clientSecret);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as Partial<SealedGmailOAuthState>;
    if (
      typeof parsed.stateHash !== 'string' ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.adminUserId !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.redirectUri !== 'string'
    ) {
      return null;
    }
    return parsed as SealedGmailOAuthState;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// HKDF-SHA-256 domain-separated AES-256-GCM envelope for single-use launch tickets
// Used by GET /api/email/gmail/oauth/start -> GET /api/email/gmail/oauth/launch
// ---------------------------------------------------------------------------

export interface SealedGmailOAuthLaunchTicket {
  nonce: string;
  adminUserId: string;
  exp: number;
  redirectUri: string;
}

const LAUNCH_TICKET_HKDF_SALT = new TextEncoder().encode('draftwork:gmail-oauth-launch:salt:v1');
const LAUNCH_TICKET_HKDF_INFO = new TextEncoder().encode('draftwork:gmail-oauth-launch:aes-256-gcm:v1');
const LAUNCH_TICKET_AAD = new TextEncoder().encode('draftwork-gmail-oauth-launch-v1');
const MAX_LAUNCH_TICKET_LENGTH = 2048;

async function deriveLaunchTicketAesKey(clientSecret: string): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(clientSecret),
    { name: 'HKDF' },
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: LAUNCH_TICKET_HKDF_SALT,
      info: LAUNCH_TICKET_HKDF_INFO,
    },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function sealGmailOAuthLaunchTicket(
  payload: SealedGmailOAuthLaunchTicket,
  clientSecret: string,
): Promise<string> {
  const key = await deriveLaunchTicketAesKey(clientSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: LAUNCH_TICKET_AAD, tagLength: 128 },
      key,
      plaintext,
    ),
  );
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return base64UrlEncodeBytes(combined);
}

export async function unsealGmailOAuthLaunchTicket(
  ticket: string,
  clientSecret: string,
): Promise<SealedGmailOAuthLaunchTicket | null> {
  if (!ticket || ticket.length > MAX_LAUNCH_TICKET_LENGTH || !/^[A-Za-z0-9\-_]+$/.test(ticket)) {
    return null;
  }
  try {
    const combined = base64UrlDecodeBytes(ticket);
    // Reject non-canonical base64url spellings. Otherwise two different final
    // characters can decode to the same bytes when the unused trailing bits vary.
    if (base64UrlEncodeBytes(combined) !== ticket) return null;
    if (combined.length <= 28) return null; // 12-byte IV + 16-byte GCM tag minimum
    const iv = new Uint8Array(combined.subarray(0, 12));
    const ciphertext = new Uint8Array(combined.subarray(12));
    const key = await deriveLaunchTicketAesKey(clientSecret);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: LAUNCH_TICKET_AAD, tagLength: 128 },
      key,
      ciphertext,
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as Partial<SealedGmailOAuthLaunchTicket>;
    if (
      typeof parsed.nonce !== 'string' ||
      !/^[A-Za-z0-9\-_]{32,128}$/.test(parsed.nonce) ||
      typeof parsed.adminUserId !== 'string' ||
      parsed.adminUserId.length < 1 ||
      parsed.adminUserId.length > 128 ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      typeof parsed.redirectUri !== 'string'
    ) {
      return null;
    }
    return {
      nonce: parsed.nonce,
      adminUserId: parsed.adminUserId,
      exp: parsed.exp,
      redirectUri: parsed.redirectUri,
    };
  } catch {
    return null;
  }
}

export function renderGmailOAuthOperatorPage(params: {
  ok: boolean;
  title: string;
  message: string;
  refreshToken?: string;
  grantedScope?: string;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const safeScope = params.grantedScope ? escapeHtml(params.grantedScope) : '';
  const tokenBlock = params.refreshToken
    ? `<div class="box">
        <p class="label">One-time GMAIL_REFRESH_TOKEN (store immediately, never commit or share)</p>
        <textarea readonly rows="4" aria-label="Gmail refresh token">${escapeHtml(params.refreshToken)}</textarea>
        <p class="cmd">npx wrangler secret put GMAIL_REFRESH_TOKEN</p>
      </div>
      <p class="warn">Close this tab immediately after storing the secret. This token is not logged or saved by Draftwork.</p>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="referrer" content="no-referrer" />
<meta name="robots" content="noindex, nofollow" />
<title>${safeTitle} — Draftwork</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f1115; color: #f3f4f6; margin: 0; padding: 48px 20px; }
  main { max-width: 640px; margin: 0 auto; background: #161920; border: 1px solid #2b313c; border-radius: 10px; padding: 28px; }
  h1 { margin: 0 0 10px; font-size: 20px; color: ${params.ok ? '#86efac' : '#fca5a5'}; }
  p { margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: #d1d5db; }
  .box { margin: 18px 0; padding: 14px; border: 1px solid #374151; border-radius: 8px; background: #0b0d11; }
  .label { font-size: 12px; font-weight: 600; color: #e5e7eb; margin-bottom: 8px; }
  textarea { width: 100%; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; padding: 10px; border-radius: 6px; border: 1px solid #374151; background: #111827; color: #f9fafb; resize: vertical; }
  .cmd { margin: 10px 0 0; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; color: #93c5fd; }
  .warn { font-size: 12px; color: #fcd34d; }
  .meta { font-size: 12px; color: #9ca3af; font-family: ui-monospace, SFMono-Regular, monospace; word-break: break-all; }
</style>
</head>
<body>
<main>
  <h1>${safeTitle}</h1>
  <p>${safeMessage}</p>
  ${safeScope ? `<p class="meta">Granted scope: ${safeScope}</p>` : ''}
  ${tokenBlock}
  <p class="meta">Testing-mode reminder: refresh tokens expire after 7 days until switched to Production or Resend.</p>
</main>
</body>
</html>`;
}
