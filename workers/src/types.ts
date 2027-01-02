export type SessionTransportMode = 'bearer' | 'cookie' | 'dual';
export type CookieSameSiteMode = 'none' | 'lax';

export interface Env {
  DB: D1Database;
  APP_NAME: string;
  ENVIRONMENT: string;
  ALLOWED_ORIGINS?: string;
  // Must match the Cloudflare Pages secret used to authenticate proxied client-IP metadata.
  PROXY_IP_HMAC_SECRET?: string;
  SESSION_TRANSPORT?: SessionTransportMode;
  COOKIE_SAME_SITE?: CookieSameSiteMode;
  // Optional secrets configured via `wrangler secret put <NAME>`
  TURNSTILE_SECRET_KEY?: string;
  GITHUB_TOKEN?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_TOKEN_ENCRYPTION_KEY?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  // Email provider abstraction (Gmail API HTTPS temporary provider or Resend)
  EMAIL_PROVIDER?: string;
  EMAIL_FROM_ADDRESS?: string;
  EMAIL_FROM_NAME?: string;
  APP_PUBLIC_URL?: string;
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REDIRECT_URI?: string;
  GMAIL_REFRESH_TOKEN?: string;
  RESEND_API_KEY?: string;
  GEMINI_API_KEY?: string;
  AI_PROVIDER?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
  ACADEMY_AI_PROVIDER?: string;
  ACADEMY_AI_ENDPOINT?: string;
  ACADEMY_AI_API_KEY?: string;
  ACADEMY_AI_MODEL?: string;
  YOUTUBE_API_KEY?: string;
  // Optional Cloudflare R2 binding (unconfigured in current phase)
  R2_BUCKET?: unknown;
  // Optional Cloudflare Durable Object bindings for production WebSocket realtime & World server directory
  REALTIME_DO?: DurableObjectNamespaceLike;
  WORLD_DIRECTORY_DO?: DurableObjectNamespaceLike;
  REALTIME_ENABLED?: string;
}

export interface DurableObjectIdLike {
  toString(): string;
}

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): DurableObjectIdLike;
  get(id: DurableObjectIdLike): DurableObjectStubLike;
}

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  getAlarm(): Promise<number | null>;
  setAlarm(scheduledTime: number): Promise<void>;
}

export interface HibernatableWebSocketLike {
  readyState?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  acceptWebSocket(ws: HibernatableWebSocketLike, tags?: string[]): void;
  getWebSockets(tag?: string): HibernatableWebSocketLike[];
}

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: Record<string, unknown>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<{ results: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<{ success: boolean; meta: Record<string, unknown> }>;
}
