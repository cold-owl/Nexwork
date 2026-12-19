export type ClientSessionTransport = 'bearer' | 'cookie' | 'dual';

function normalizeBaseUrl(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '');
}

function resolveTransport(raw: string | undefined): ClientSessionTransport {
  if (raw === 'cookie' || raw === 'dual') return raw;
  return 'bearer';
}

const API_BASE_URL = normalizeBaseUrl(
  typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_API_BASE_URL as string | undefined) : undefined,
);

const SESSION_TRANSPORT: ClientSessionTransport = resolveTransport(
  typeof import.meta !== 'undefined'
    ? (import.meta.env?.VITE_SESSION_TRANSPORT as string | undefined)
    : undefined,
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
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let activeToken: string | null = null;

/**
 * Auth token is held strictly in JS memory — never in localStorage or sessionStorage.
 */
export function setAuthToken(token: string | null): void {
  activeToken = token;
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
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (isMutatingMethod(options.method) && !headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'Draftwork');
  }
  if (SESSION_TRANSPORT !== 'cookie' && activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  const credentials: RequestCredentials =
    options.credentials ?? (SESSION_TRANSPORT === 'bearer' ? 'same-origin' : 'include');

  const response = await fetch(buildApiUrl(path), {
    ...options,
    headers,
    credentials,
  });

  const isJson = response.headers.get('content-type')?.includes('application/json');
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed (${response.status})`;
    throw new ApiError(message, response.status);
  }

  return payload as T;
}
