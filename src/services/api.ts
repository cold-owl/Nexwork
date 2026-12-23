export type ClientSessionTransport = 'bearer' | 'cookie' | 'dual';

function normalizeBaseUrl(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '');
}

function resolveTransport(raw: string | undefined, apiBaseUrl: string): ClientSessionTransport {
  if (raw === 'cookie' || raw === 'dual') return raw;
  // Same-origin deployments (empty VITE_API_BASE_URL) always support HttpOnly cookie persistence cleanly.
  if (!apiBaseUrl) return 'dual';
  if (raw === 'bearer') return 'bearer';
  return 'dual';
}

const API_BASE_URL = normalizeBaseUrl(
  typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_API_BASE_URL as string | undefined) : undefined,
);

const SESSION_TRANSPORT: ClientSessionTransport = resolveTransport(
  typeof import.meta !== 'undefined'
    ? (import.meta.env?.VITE_SESSION_TRANSPORT as string | undefined)
    : undefined,
  API_BASE_URL,
);

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function getSessionTransport(): ClientSessionTransport {
  return SESSION_TRANSPORT;
}

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export class ApiError extends Error {
  status: number;
  requestId?: string;
  constructor(message: string, status: number, requestId?: string) {
    super(message);
    this.status = status;
    this.requestId = requestId;
  }
}

let activeToken: string | null = null;
const inflightGets = new Map<string, Promise<unknown>>();

/**
 * Auth token is held strictly in JS memory — never in localStorage or sessionStorage.
 */
export function setAuthToken(token: string | null): void {
  activeToken = token;
  inflightGets.clear();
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
  const url = buildApiUrl(path);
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
    if (SESSION_TRANSPORT !== 'cookie' && activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    }

    const credentials: RequestCredentials =
      options.credentials ?? (SESSION_TRANSPORT === 'bearer' ? 'same-origin' : 'include');

    const response = await fetch(url, {
      ...options,
      method,
      headers,
      credentials,
    });

    const requestId = response.headers.get('X-Request-Id') ?? undefined;
    const isJson = response.headers.get('content-type')?.includes('application/json');
    const payload = isJson ? await response.json() : null;

    if (!response.ok) {
      const message =
        payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
          ? payload.error
          : `Request failed (${response.status})`;
      throw new ApiError(message, response.status, requestId);
    }

    return payload as T;
  })();

  if (dedupKey) {
    inflightGets.set(dedupKey, exec);
    try {
      return await exec;
    } finally {
      inflightGets.delete(dedupKey);
    }
  }

  return exec;
}
