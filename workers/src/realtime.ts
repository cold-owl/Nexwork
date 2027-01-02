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
import {
  MAX_WORLD_SERVER_PLAYERS,
  isValidWorldServerId,
  worldServerDoName,
} from '../../src/lib/worldServerDirectory.ts';
import { bytesToBase64Url, sha256Hex } from './crypto.ts';
import { jsonResponse, parseAllowedOrigins } from './http.ts';
import { checkDistributedRateLimit } from './rateLimit.ts';
import { GLOBAL_REALTIME_DO_NAME } from './realtimeDo.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

export function isRealtimeConfigured(env: Pick<Env, 'REALTIME_DO' | 'REALTIME_ENABLED'>): boolean {
  return Boolean(env.REALTIME_DO && env.REALTIME_ENABLED === 'true');
}

export function getRealtimeStatus(
  env: Pick<Env, 'REALTIME_DO' | 'REALTIME_ENABLED' | 'WORLD_DIRECTORY_DO'>,
): RealtimeStatusResponse {
  if (isRealtimeConfigured(env)) {
    return {
      available: true,
      mode: 'durable-objects',
      transport: 'cloudflare-durable-objects',
      wsPath: NOCTURNE_WS_PATH,
      ticketEndpoint: REALTIME_TICKET_ENDPOINT,
      worldMultiplayer: {
        enabled: true,
        maxPlayersPerServer: MAX_WORLD_SERVER_PLAYERS,
        directoryConfigured: Boolean(env.WORLD_DIRECTORY_DO),
      },
    };
  }
  return {
    available: false,
    mode: 'unconfigured',
    transport: 'none',
    wsPath: NOCTURNE_WS_PATH,
    ticketEndpoint: REALTIME_TICKET_ENDPOINT,
    reason: 'Cloudflare Durable Object realtime binding is not enabled in this deployment.',
    worldMultiplayer: {
      enabled: false,
      maxPlayersPerServer: MAX_WORLD_SERVER_PLAYERS,
      directoryConfigured: Boolean(env.WORLD_DIRECTORY_DO),
    },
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

function getHubStub(env: Env, serverId?: string | null) {
  if (!env.REALTIME_DO) return null;
  const doName = serverId ? worldServerDoName(serverId) : GLOBAL_REALTIME_DO_NAME;
  const id = env.REALTIME_DO.idFromName(doName);
  return env.REALTIME_DO.get(id);
}

async function collectUserWorldServerIds(env: Env, userId?: string): Promise<string[]> {
  if (!userId) return [];
  const serverIds = new Set<string>();
  try {
    const assigned = await env.DB
      .prepare('SELECT server_id FROM world_server_assignments WHERE user_id = ?')
      .bind(userId)
      .all<{ server_id: string }>();
    for (const r of assigned.results) {
      if (isValidWorldServerId(r.server_id)) serverIds.add(r.server_id);
    }
    const reserved = await env.DB
      .prepare("SELECT server_id FROM world_server_reservations WHERE user_id = ? AND status = 'reserved'")
      .bind(userId)
      .all<{ server_id: string }>();
    for (const r of reserved.results) {
      if (isValidWorldServerId(r.server_id)) serverIds.add(r.server_id);
    }
  } catch {
    // Table may not exist in older migration rehearsal fixtures
  }
  return Array.from(serverIds);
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

    const body = (await request.json().catch(() => null)) as {
      serverId?: string | null;
      reservationId?: string | null;
    } | null;

    let serverId: string | null = null;
    let reservationId: string | null = null;

    if (body && typeof body.serverId === 'string' && body.serverId.trim()) {
      const candidateServerId = body.serverId.trim();
      if (!isValidWorldServerId(candidateServerId)) {
        return jsonResponse(
          { error: 'Invalid World server identifier.', code: 'INVALID_SERVER_ID' },
          400,
          request,
          env,
          { noStore: true },
        );
      }
      const serverRow = await env.DB
        .prepare('SELECT server_id, is_private, owner_user_id, status FROM world_servers WHERE server_id = ? LIMIT 1')
        .bind(candidateServerId)
        .first<{ server_id: string; is_private: number; owner_user_id: string | null; status: string }>();
      if (!serverRow || serverRow.status !== 'active') {
        return jsonResponse(
          { error: 'World server not found.', code: 'SERVER_NOT_FOUND' },
          404,
          request,
          env,
          { noStore: true },
        );
      }
      if (serverRow.is_private && serverRow.owner_user_id !== auth.user.id) {
        const nowIsoCheck = new Date(nowMs).toISOString();
        const allowedInvite = await env.DB
          .prepare(
            `SELECT 1 AS ok FROM world_server_invitations
             WHERE server_id = ? AND to_user_id = ? AND (status = 'accepted' OR (status = 'pending' AND expires_at > ?))
             LIMIT 1`,
          )
          .bind(candidateServerId, auth.user.id, nowIsoCheck)
          .first<{ ok: number }>();
        const allowedAssignment = await env.DB
          .prepare('SELECT 1 AS ok FROM world_server_assignments WHERE server_id = ? AND user_id = ? LIMIT 1')
          .bind(candidateServerId, auth.user.id)
          .first<{ ok: number }>();
        if (!allowedInvite && !allowedAssignment) {
          return jsonResponse(
            { error: 'You do not have permission to join this private World server.', code: 'SERVER_FORBIDDEN' },
            403,
            request,
            env,
            { noStore: true },
          );
        }
      }
      serverId = candidateServerId;

      if (typeof body.reservationId === 'string' && body.reservationId.trim()) {
        const candidateRes = body.reservationId.trim();
        const resRow = await env.DB
          .prepare(
            `SELECT reservation_id FROM world_server_reservations
             WHERE reservation_id = ? AND user_id = ? AND server_id = ? AND status = 'reserved' AND expires_at > ?
             LIMIT 1`,
          )
          .bind(candidateRes, auth.user.id, serverId, new Date(nowMs).toISOString())
          .first<{ reservation_id: string }>();
        if (!resRow) {
          return jsonResponse(
            { error: 'Server slot reservation is invalid or expired.', code: 'RESERVATION_INVALID' },
            409,
            request,
            env,
            { noStore: true },
          );
        }
        reservationId = candidateRes;
      }
    }

    const ticket = generateWsTicket();
    const ticketHash = await sha256Hex(ticket);
    const sessionTokenHash = await sha256Hex(sessionToken);
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + REALTIME_TICKET_TTL_SECONDS * 1000).toISOString();

    if (serverId) {
      await env.DB
        .prepare(
          `INSERT INTO realtime_ws_tickets
             (ticket_hash, user_id, session_token_hash, origin, expires_at, consumed_at, created_at, server_id, reservation_id)
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        )
        .bind(ticketHash, auth.user.id, sessionTokenHash, matchedOrigin, expiresAt, createdAt, serverId, reservationId)
        .run();
    } else {
      await env.DB
        .prepare(
          `INSERT INTO realtime_ws_tickets
             (ticket_hash, user_id, session_token_hash, origin, expires_at, consumed_at, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?)`,
        )
        .bind(ticketHash, auth.user.id, sessionTokenHash, matchedOrigin, expiresAt, createdAt)
        .run();
    }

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
      ...(serverId ? { serverId, reservationId } : {}),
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
      `SELECT t.user_id, t.session_token_hash, t.server_id, t.reservation_id,
              u.username, u.display_name, u.platform_role, u.deactivated_at,
              s.expires_at AS session_expires_at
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
      server_id: string | null;
      reservation_id: string | null;
      username: string;
      display_name: string;
      platform_role: 'user' | 'moderator' | 'admin';
      deactivated_at: string | null;
      session_expires_at: string | null;
    }>();

  if (!row || row.deactivated_at || !row.session_expires_at || row.session_expires_at <= nowIso) {
    return jsonResponse({ error: 'Associated session is no longer active.' }, 401, request, env, { noStore: true });
  }

  const targetServerId = row.server_id && isValidWorldServerId(row.server_id) ? row.server_id : null;
  const stub = getHubStub(env, targetServerId);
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
  if (targetServerId) {
    forwardHeaders.set('x-rt-server-id', targetServerId);
    forwardHeaders.set('x-rt-max-players', String(MAX_WORLD_SERVER_PLAYERS));
    if (row.reservation_id) {
      forwardHeaders.set('x-rt-reservation-id', row.reservation_id);
    }
  }

  const upgradeRes = await stub.fetch('https://realtime.internal/internal/connect', {
    method: 'GET',
    headers: forwardHeaders,
  });

  if (upgradeRes.status === 101 && targetServerId && row.reservation_id) {
    await env.DB
      .prepare("UPDATE world_server_reservations SET status = 'consumed', updated_at = ? WHERE reservation_id = ?")
      .bind(nowIso, row.reservation_id)
      .run()
      .catch(() => {});
  }

  return upgradeRes;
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
  const sessionTokenHash = await sha256Hex(token);
  const targets = [getHubStub(env)];

  try {
    const sessionRow = await env.DB
      .prepare('SELECT user_id FROM sessions WHERE token_hash = ? LIMIT 1')
      .bind(sessionTokenHash)
      .first<{ user_id: string }>();
    const serverIds = await collectUserWorldServerIds(env, sessionRow?.user_id);
    for (const sid of serverIds) {
      targets.push(getHubStub(env, sid));
    }
  } catch {
    // Best-effort fan-out
  }

  await Promise.all(
    targets
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((stub) =>
        stub
          .fetch('https://realtime.internal/internal/revoke-session', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionTokenHash }),
          })
          .catch(() => {}),
      ),
  );
}

export async function notifyRealtimeUserRevoked(
  env: Env,
  userId: string,
  keepToken?: string,
): Promise<void> {
  if (!isRealtimeConfigured(env)) return;
  const keepSessionHash = keepToken ? await sha256Hex(keepToken) : undefined;
  const targets = [getHubStub(env)];
  const serverIds = await collectUserWorldServerIds(env, userId);
  for (const sid of serverIds) {
    targets.push(getHubStub(env, sid));
  }
  await Promise.all(
    targets
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((stub) =>
        stub
          .fetch('https://realtime.internal/internal/revoke-user', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ userId, keepSessionHash }),
          })
          .catch(() => {}),
      ),
  );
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
