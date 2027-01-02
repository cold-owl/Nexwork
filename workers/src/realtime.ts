/**
 * NOCTURNE Phase 4 — Cloudflare Worker Realtime Ticket Issuance & WebSocket Upgrade Entry.
 *
 * Security invariants:
 *   1. Session bearer tokens are NEVER accepted or emitted in WebSocket query strings.
 *   2. `POST /api/realtime/ticket` requires an authenticated session (cookie or Authorization
 *      header), validates exact browser `Origin`, stores only the SHA-256 hash of a 32-byte
 *      random ticket in D1 (`realtime_ws_tickets`), and expires tickets in 30 seconds.
 *   3. `GET /ws/nocturne?ticket=...` rejects raw `?token=`, rejects missing/null/cross-origin
 *      `Origin`, consumes the ticket atomically (`consumed_at IS NULL AND expires_at > ? AND
 *      origin = ?`), re-verifies the session & user are active, and forwards to the Durable Object.
 *   4. When `REALTIME_DO` is unbound or `REALTIME_ENABLED !== 'true'`, status honestly reports
 *      `available: false, mode: 'unconfigured'` and ticket/WS routes return `503`.
 */

import {
  NOCTURNE_WS_PATH,
  REALTIME_STATUS_ENDPOINT,
  REALTIME_TICKET_ENDPOINT,
  REALTIME_TICKET_TTL_SECONDS,
  TICKET_RATE_MAX_PER_WINDOW,
  TICKET_RATE_WINDOW_MS,
  isAllowedWsOrigin,
  normalizeExactOrigin,
  type RealtimeStatusResponse,
  type RealtimeTicketResponse,
  type WorkspaceRealtimeEvent,
} from '../../src/lib/nocturneRealtime.ts';
import { bytesToBase64Url, sha256Hex } from './crypto.ts';
import { jsonResponse, parseAllowedOrigins } from './http.ts';
import { checkDistributedRateLimit } from './rateLimit.ts';
import { GLOBAL_REALTIME_DO_NAME } from './realtimeDo.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

export function isRealtimeConfigured(env: Pick<Env, 'REALTIME_DO' | 'REALTIME_ENABLED'>): boolean {
  return Boolean(env.REALTIME_DO && env.REALTIME_ENABLED === 'true');
}

export function getRealtimeStatus(env: Pick<Env, 'REALTIME_DO' | 'REALTIME_ENABLED'>): RealtimeStatusResponse {
  if (isRealtimeConfigured(env)) {
    return {
      available: true,
      mode: 'durable-objects',
      transport: 'cloudflare-durable-objects',
      wsPath: NOCTURNE_WS_PATH,
      ticketEndpoint: REALTIME_TICKET_ENDPOINT,
    };
  }
  return {
    available: false,
    mode: 'unconfigured',
    transport: 'none',
    wsPath: NOCTURNE_WS_PATH,
    ticketEndpoint: REALTIME_TICKET_ENDPOINT,
    reason: 'Cloudflare Durable Object realtime binding is not enabled in this deployment.',
  };
}

function getAllowedWsOriginsForRequest(request: Request, env: Pick<Env, 'ALLOWED_ORIGINS' | 'ENVIRONMENT'>): string[] {
  const configured = parseAllowedOrigins(env);
  const urlOrigin = normalizeExactOrigin(new URL(request.url).origin);
  if (configured.length > 0) {
    // Allow exact configured origins plus exact same-origin Worker/proxy URL when matching
    return urlOrigin && !configured.includes(urlOrigin) ? [...configured, urlOrigin] : configured;
  }
  // In non-production / local tests where ALLOWED_ORIGINS is empty, allow only exact same-origin
  const environment = (env.ENVIRONMENT ?? '').toLowerCase();
  if (environment !== 'production' && urlOrigin) {
    return [urlOrigin];
  }
  return [];
}

function generateWsTicket(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function getHubStub(env: Env) {
  if (!env.REALTIME_DO) return null;
  const id = env.REALTIME_DO.idFromName(GLOBAL_REALTIME_DO_NAME);
  return env.REALTIME_DO.get(id);
}

export async function handleRealtimeHttpRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  sessionToken: string | undefined,
  requireAuth: () => Promise<{ user: UserRow | null; response: Response | null }>,
): Promise<Response | null> {
  if (pathname === REALTIME_STATUS_ENDPOINT && method === 'GET') {
    return jsonResponse(getRealtimeStatus(env), 200, request, env, { noStore: true });
  }

  // Preserve the preview-compatible public summary while sourcing live counts from
  // the single global Durable Object (deduplicated by user, excluding invisible users).
  if (pathname === '/api/presence/summary' && method === 'GET') {
    if (!isRealtimeConfigured(env)) {
      return jsonResponse(
        { onlineCount: 0, available: false, reason: getRealtimeStatus(env).reason },
        200,
        request,
        env,
        { noStore: true },
      );
    }
    const hub = getHubStub(env);
    if (!hub) {
      return jsonResponse({ error: 'Realtime presence is unavailable.', code: 'REALTIME_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
    try {
      const status = await hub.fetch('https://realtime.internal/internal/status', { method: 'GET' });
      if (!status.ok) {
        return jsonResponse({ error: 'Realtime presence is unavailable.', code: 'REALTIME_UNAVAILABLE' }, 503, request, env, { noStore: true });
      }
      const data = await status.json() as { onlineCount?: unknown; socketCount?: unknown };
      const onlineCount = Number(data.onlineCount);
      const socketCount = Number(data.socketCount);
      if (!Number.isSafeInteger(onlineCount) || onlineCount < 0 || !Number.isSafeInteger(socketCount) || socketCount < 0) {
        return jsonResponse({ error: 'Realtime presence returned an invalid status.', code: 'REALTIME_INVALID_STATUS' }, 502, request, env, { noStore: true });
      }
      return jsonResponse({ onlineCount, available: true }, 200, request, env, { noStore: true });
    } catch {
      return jsonResponse({ error: 'Realtime presence is unavailable.', code: 'REALTIME_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
  }

  if (pathname === REALTIME_TICKET_ENDPOINT && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user || !sessionToken) return auth.response;

    if (!isRealtimeConfigured(env)) {
      return jsonResponse(
        {
          error: 'Production realtime is not configured in this deployment.',
          code: 'REALTIME_UNCONFIGURED',
          capability: getRealtimeStatus(env),
        },
        503,
        request,
        env,
        { noStore: true },
      );
    }

    const allowedOrigins = getAllowedWsOriginsForRequest(request, env);
    const originHeader = request.headers.get('origin');
    const matchedOrigin = isAllowedWsOrigin(originHeader, allowedOrigins);
    if (!matchedOrigin) {
      return jsonResponse(
        { error: 'Valid allowlisted Origin header is required to issue a realtime ticket.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }

    const nowMs = Date.now();
    const strictEnvironment = ['production', 'staging'].includes((env.ENVIRONMENT ?? '').toLowerCase());
    const userSubject = await sha256Hex(`draftwork-realtime-ticket:${auth.user.id}`);
    const ticketRateLimit = await checkDistributedRateLimit(
      env.DB,
      request,
      { bucket: 'realtime-ticket', maxRequests: TICKET_RATE_MAX_PER_WINDOW, windowMs: TICKET_RATE_WINDOW_MS },
      nowMs,
      userSubject,
      !strictEnvironment,
    );

    if (ticketRateLimit.unavailable) {
      return jsonResponse(
        { error: 'Realtime ticket rate-limit storage is unavailable.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' },
        503,
        request,
        env,
        { noStore: true },
      );
    }
    if (!ticketRateLimit.allowed) {
      return jsonResponse(
        { error: 'Too many realtime ticket requests. Please wait a moment.' },
        429,
        request,
        env,
        { noStore: true, extraHeaders: { 'Retry-After': String(ticketRateLimit.retryAfterSeconds) } },
      );
    }

    const ticket = generateWsTicket();
    const ticketHash = await sha256Hex(ticket);
    const sessionTokenHash = await sha256Hex(sessionToken);
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + REALTIME_TICKET_TTL_SECONDS * 1000).toISOString();

    await env.DB
      .prepare(
        `INSERT INTO realtime_ws_tickets
           (ticket_hash, user_id, session_token_hash, origin, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(ticketHash, auth.user.id, sessionTokenHash, matchedOrigin, expiresAt, createdAt)
      .run();

    // Opportunistic bounded cleanup of expired tickets
    await env.DB
      .prepare('DELETE FROM realtime_ws_tickets WHERE expires_at <= ?')
      .bind(createdAt)
      .run()
      .catch(() => {});

    const wsUrl = new URL(NOCTURNE_WS_PATH, new URL(request.url).origin);
    wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    const payload: RealtimeTicketResponse = {
      ticket,
      expiresAt,
      wsPath: NOCTURNE_WS_PATH,
      wsUrl: wsUrl.toString(),
      mode: 'durable-objects',
    };
    return jsonResponse(payload, 201, request, env, { noStore: true });
  }

  return null;
}

export async function handleRealtimeWebSocketUpgrade(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (request.method.toUpperCase() !== 'GET') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, request, env, { noStore: true });
  }

  if (!isRealtimeConfigured(env)) {
    return jsonResponse(
      { error: 'Production realtime is not configured in this deployment.', code: 'REALTIME_UNCONFIGURED' },
      503,
      request,
      env,
      { noStore: true },
    );
  }

  const upgradeHeader = request.headers.get('upgrade')?.toLowerCase();
  if (upgradeHeader !== 'websocket') {
    return jsonResponse({ error: 'Expected WebSocket upgrade request.' }, 426, request, env, { noStore: true });
  }

  // Strictly forbid exposing raw session bearer tokens in WebSocket query strings
  if (url.searchParams.has('token')) {
    return jsonResponse(
      { error: 'Session bearer tokens are forbidden in WebSocket query strings. Use a short-lived ticket.' },
      401,
      request,
      env,
      { noStore: true },
    );
  }

  const allowedOrigins = getAllowedWsOriginsForRequest(request, env);
  const matchedOrigin = isAllowedWsOrigin(request.headers.get('origin'), allowedOrigins);
  if (!matchedOrigin) {
    return jsonResponse(
      { error: 'Cross-origin or missing Origin WebSocket connection rejected.' },
      403,
      request,
      env,
      { noStore: true },
    );
  }

  const ticket = url.searchParams.get('ticket')?.trim();
  if (!ticket || ticket.length < 24 || ticket.length > 128) {
    return jsonResponse({ error: 'Missing or invalid WebSocket connection ticket.' }, 401, request, env, {
      noStore: true,
    });
  }

  const ticketHash = await sha256Hex(ticket);
  const nowIso = new Date().toISOString();

  // Atomically mark the ticket consumed only if unused, unexpired, and matching exact Origin
  const consumeResult = await env.DB
    .prepare(
      `UPDATE realtime_ws_tickets
       SET consumed_at = ?
       WHERE ticket_hash = ?
         AND consumed_at IS NULL
         AND expires_at > ?
         AND origin = ?`,
    )
    .bind(nowIso, ticketHash, nowIso, matchedOrigin)
    .run();

  const changes = Number((consumeResult.meta as { changes?: number } | undefined)?.changes ?? 0);
  if (!consumeResult.success || changes !== 1) {
    return jsonResponse({ error: 'WebSocket ticket is invalid, expired, origin-mismatched, or already used.' }, 401, request, env, {
      noStore: true,
    });
  }

  const row = await env.DB
    .prepare(
      `SELECT t.user_id, t.session_token_hash, u.username, u.display_name, u.platform_role, u.deactivated_at, s.expires_at AS session_expires_at
       FROM realtime_ws_tickets t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN sessions s ON s.token_hash = t.session_token_hash AND s.user_id = t.user_id
       WHERE t.ticket_hash = ?
       LIMIT 1`,
    )
    .bind(ticketHash)
    .first<{
      user_id: string;
      session_token_hash: string;
      username: string;
      display_name: string;
      platform_role: 'user' | 'moderator' | 'admin';
      deactivated_at: string | null;
      session_expires_at: string | null;
    }>();

  if (!row || row.deactivated_at || !row.session_expires_at || row.session_expires_at <= nowIso) {
    return jsonResponse({ error: 'Associated session is no longer active.' }, 401, request, env, { noStore: true });
  }

  const stub = getHubStub(env);
  if (!stub) {
    return jsonResponse({ error: 'Realtime Durable Object unavailable.' }, 503, request, env, { noStore: true });
  }

  const forwardHeaders = new Headers();
  forwardHeaders.set('upgrade', 'websocket');
  forwardHeaders.set('connection', 'Upgrade');
  forwardHeaders.set('x-rt-user-id', row.user_id);
  forwardHeaders.set('x-rt-username', row.username);
  forwardHeaders.set('x-rt-display-name', row.display_name);
  forwardHeaders.set('x-rt-platform-role', row.platform_role);
  forwardHeaders.set('x-rt-session-hash', row.session_token_hash);

  return stub.fetch('https://realtime.internal/internal/connect', {
    method: 'GET',
    headers: forwardHeaders,
  });
}

export async function notifyRealtimeProjectEvent(
  env: Env,
  projectSlug: string,
  kind: WorkspaceRealtimeEvent['kind'],
  summary: string,
  actorName: string,
): Promise<void> {
  if (!isRealtimeConfigured(env)) return;
  const stub = getHubStub(env);
  if (!stub) return;
  await stub
    .fetch('https://realtime.internal/internal/project-event', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectSlug,
        kind,
        summary,
        actorName,
        at: new Date().toISOString(),
      }),
    })
    .catch(() => {});
}

export async function notifyRealtimeSessionRevoked(env: Env, token: string | undefined): Promise<void> {
  if (!token || !isRealtimeConfigured(env)) return;
  const stub = getHubStub(env);
  if (!stub) return;
  const sessionTokenHash = await sha256Hex(token);
  await stub
    .fetch('https://realtime.internal/internal/revoke-session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionTokenHash }),
    })
    .catch(() => {});
}

export async function notifyRealtimeUserRevoked(
  env: Env,
  userId: string,
  keepToken?: string,
): Promise<void> {
  if (!isRealtimeConfigured(env)) return;
  const stub = getHubStub(env);
  if (!stub) return;
  const keepSessionHash = keepToken ? await sha256Hex(keepToken) : undefined;
  await stub
    .fetch('https://realtime.internal/internal/revoke-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, keepSessionHash }),
    })
    .catch(() => {});
}

export async function notifyRealtimeMembershipChanged(
  env: Env,
  projectSlug: string,
  userId: string,
): Promise<void> {
  if (!isRealtimeConfigured(env)) return;
  const stub = getHubStub(env);
  if (!stub) return;
  await stub
    .fetch('https://realtime.internal/internal/membership-changed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectSlug, userId }),
    })
    .catch(() => {});
}
