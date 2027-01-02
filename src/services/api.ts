export type ClientSessionTransport = 'bearer' | 'cookie' | 'dual';

export function resolveApiBaseUrl(_raw?: string): string {
  // Always enforce same-origin (/api/*) in the browser so first-party HttpOnly cookies,
  // CSRF checks, and CSP `connect-src 'self'` hold regardless of build-time env vars
  // such as a stale VITE_API_BASE_URL in Cloudflare Pages.
  return '';
}

function resolveTransport(raw: string | undefined): ClientSessionTransport {
  if (raw === 'cookie' || raw === 'dual') return raw;
  return 'dual';
}

const API_BASE_URL = resolveApiBaseUrl();

const SESSION_TRANSPORT: ClientSessionTransport = resolveTransport(
  typeof import.meta !== 'undefined'
    ? (import.meta.env?.VITE_SESSION_TRANSPORT as string | undefined)
    : undefined,
);

const COOKIE_ONLY_AUTH_PATHS = new Set<string>(['/api/auth/login', '/api/auth/register']);

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function getSessionTransport(): ClientSessionTransport {
  return SESSION_TRANSPORT;
}

export function isSameOriginApi(): boolean {
  return true;
}

export function buildApiUrl(path: string): string {
  const trimmed = path.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
    throw new Error('Browser API requests must use same-origin relative /api/* paths.');
  }
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (!normalizedPath.startsWith('/api/')) {
    throw new Error('Browser API requests must target the same-origin /api/* proxy.');
  }
  return `${API_BASE_URL}${normalizedPath}`;
}

export class ApiError extends Error {
  status: number;
  requestId?: string;
  code?: string;
  layer?: string;
  remediation?: string;
  diagnosticCode?: string;
  data?: unknown;
  constructor(
    message: string,
    status: number,
    requestId?: string,
    code?: string,
    meta?: { layer?: string; remediation?: string; diagnosticCode?: string },
    data?: unknown,
  ) {
    super(message);
    this.status = status;
    this.requestId = requestId;
    this.code = code;
    this.layer = meta?.layer;
    this.remediation = meta?.remediation;
    this.diagnosticCode = meta?.diagnosticCode;
    this.data = data;
  }
}

let activeToken: string | null = null;
const inflightGets = new Map<string, Promise<unknown>>();

/**
 * Auth tokens are NEVER stored in localStorage or sessionStorage.
 * In same-origin mode, the browser relies strictly on HttpOnly; Secure; SameSite=Lax cookies
 * and requests X-Draftwork-Cookie-Only: 1 so login/register omit raw tokens from JSON.
 */
export function clearInflightApiRequests(): void {
  inflightGets.clear();
}

export function setAuthToken(token: string | null): void {
  activeToken = token;
  clearInflightApiRequests();
}

export function getAuthToken(): string | null {
  return activeToken;
}

function isMutatingMethod(method?: string): boolean {
  const upper = (method ?? 'GET').toUpperCase();
  return upper === 'POST' || upper === 'PUT' || upper === 'PATCH' || upper === 'DELETE';
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = buildApiUrl(normalizedPath);
  const canDedup = method === 'GET' && !options.signal;
  const dedupKey = canDedup ? `${url}|${activeToken ? 'auth' : 'anon'}` : null;

  if (dedupKey) {
    const existing = inflightGets.get(dedupKey);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const exec = (async (): Promise<T> => {
    const headers = new Headers(options.headers);
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (isMutatingMethod(method) && !headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'Draftwork');
    }
    // Same-origin login/register calls opt into HttpOnly cookie-only responses.
    // Never attach the previous account's bearer token to a new identity request:
    // dual-mode Workers prefer Authorization over the newly-issued session cookie.
    const cookieOnlyAuthRequest =
      isSameOriginApi() && method === 'POST' && COOKIE_ONLY_AUTH_PATHS.has(normalizedPath);
    if (cookieOnlyAuthRequest) {
      headers.set('X-Draftwork-Cookie-Only', '1');
    }
    if (SESSION_TRANSPORT !== 'cookie' && activeToken && !cookieOnlyAuthRequest) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    }

    const credentials: RequestCredentials =
      options.credentials ?? (SESSION_TRANSPORT === 'bearer' && !isSameOriginApi() ? 'same-origin' : 'include');

    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        method,
        headers,
        credentials,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiError(
        'Could not connect to Draftwork. Check your internet connection, privacy/content-blocker rules, or try again shortly.',
        0,
      );
    }

    const requestId = response.headers.get('X-Request-Id') ?? undefined;
    if (response.status === 204) return undefined as T;

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = /(?:application\/json|[a-z0-9.+-]+\/[^;]+\+json)/i.test(contentType);
    if (!isJson) {
      const message = response.ok
        ? 'The API returned a non-JSON response. The requested endpoint may be missing or the API proxy may be serving the application page instead.'
        : `Request failed (${response.status})`;
      throw new ApiError(message, response.status, requestId);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError('The API returned malformed JSON. Please retry or contact support if this persists.', response.status, requestId);
    }

    if (!response.ok) {
      const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
      const message =
        obj && typeof obj.error === 'string'
          ? obj.error
          : `Request failed (${response.status})`;
      const code = obj && typeof obj.code === 'string' ? obj.code : undefined;
      const layer = obj && typeof obj.layer === 'string' ? obj.layer : undefined;
      const remediation = obj && typeof obj.remediation === 'string' ? obj.remediation : undefined;
      const diagnosticCode = obj && typeof obj.diagnosticCode === 'string' ? obj.diagnosticCode : undefined;
      const bodyRequestId = obj && typeof obj.requestId === 'string' ? obj.requestId : undefined;
      throw new ApiError(
        message,
        response.status,
        requestId ?? bodyRequestId,
        code,
        {
          layer,
          remediation,
          diagnosticCode,
        },
        payload,
      );
    }

    if (payload === null || typeof payload !== 'object') {
      throw new ApiError('The API returned an empty or invalid JSON payload.', response.status, requestId);
    }
    return payload as T;
  })();

  if (dedupKey) {
    inflightGets.set(dedupKey, exec);
    const cleanup = () => {
      if (inflightGets.get(dedupKey) === exec) {
        inflightGets.delete(dedupKey);
      }
    };
    exec.then(cleanup, cleanup);
  }

  return exec;
}
