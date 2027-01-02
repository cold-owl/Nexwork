/**
 * Centralized AI Provider Configuration, Endpoint Safety & Diagnostics.
 *
 * Shared pure module (zero Node/DOM/Cloudflare imports) used by Express preview,
 * Cloudflare Workers, and unit tests.
 *
 * Design rules:
 * - Zero unverified or hardcoded default model names.
 * - Explicit provider selection required (no silent cross-provider fallback).
 * - Strict credential isolation: a Gemini-only API key is never reused for any
 *   other provider or custom endpoint.
 * - Never embeds API keys in URL query strings or diagnostic responses.
 * - Hardened SSRF host checks for IPv4, IPv6, IPv6-mapped IPv4, CGNAT,
 *   decimal/hex/octal encodings, and internal hostnames.
 */

import { ResponseBodyTooLargeError, fetchResponseWithTimeout } from './boundedFetch';

export type CanonicalAiProvider =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'openai_compatible';

export type AiProviderFamily = 'gemini' | 'anthropic' | 'openai_compatible';

export type AiConfigDiagnosticCode =
  | 'OK'
  | 'MISSING_PROVIDER'
  | 'UNSUPPORTED_PROVIDER'
  | 'MISSING_MODEL'
  | 'INVALID_MODEL'
  | 'MISSING_CREDENTIALS'
  | 'MISSING_ENDPOINT'
  | 'BLOCKED_ENDPOINT';

export type AiErrorCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_AUTH_ERROR'
  | 'AI_RATE_LIMITED'
  | 'AI_MODEL_NOT_FOUND'
  | 'AI_TIMEOUT'
  | 'AI_EMPTY_RESPONSE'
  | 'AI_UPSTREAM_ERROR'
  | 'AI_INVALID_OUTPUT'
  | 'AI_QUOTA_EXCEEDED';

export interface AiRetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryableStatuses: readonly number[];
}

export const DEFAULT_AI_RETRY_POLICY: AiRetryPolicy = Object.freeze({
  maxRetries: 1,
  baseDelayMs: 250,
  maxDelayMs: 2_000,
  retryableStatuses: Object.freeze([429, 502, 503, 504]),
});

export interface AiProviderLimits {
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  defaultMaxOutputTokens: number;
  maxOutputTokensCap: number;
}

export const DEFAULT_AI_LIMITS: AiProviderLimits = Object.freeze({
  defaultTimeoutMs: 25_000,
  maxTimeoutMs: 60_000,
  defaultMaxOutputTokens: 1_200,
  maxOutputTokensCap: 16_000,
});

export interface AiEnvInput {
  ACADEMY_AI_PROVIDER?: string;
  ACADEMY_AI_ENDPOINT?: string;
  ACADEMY_AI_MODEL?: string;
  ACADEMY_AI_API_KEY?: string;
  AI_PROVIDER?: string;
  AI_ENDPOINT?: string;
  AI_MODEL?: string;
  AI_API_KEY?: string;
  GEMINI_API_KEY?: string;
}

export interface ResolvedAiProviderConfig {
  configured: boolean;
  diagnosticCode: AiConfigDiagnosticCode;
  diagnosticMessage: string | null;
  provider: CanonicalAiProvider | null;
  family: AiProviderFamily | null;
  providerLabel: string;
  model: string | null;
  endpoint: string | null;
  apiKey: string | null;
  timeoutMs: number;
  maxOutputTokens: number;
  retryPolicy: AiRetryPolicy;
}

/** Public, secret-free diagnostic snapshot safe to return from status/health endpoints. */
export interface PublicAiProviderDiagnostics {
  configured: boolean;
  diagnosticCode: AiConfigDiagnosticCode;
  diagnosticMessage: string | null;
  provider: CanonicalAiProvider | null;
  providerLabel: string;
  model: string | null;
  limits: {
    defaultTimeoutMs: number;
    maxOutputTokensCap: number;
    maxRetries: number;
  };
}

export interface AiProviderError {
  ok: false;
  code: AiErrorCode;
  status: number;
  retryable: boolean;
  message: string;
}

export interface AiProviderHealthResult {
  ok: boolean;
  status: 'ready' | 'unconfigured' | 'unavailable';
  diagnosticCode: AiConfigDiagnosticCode;
  provider: CanonicalAiProvider | null;
  providerLabel: string;
  model: string | null;
  message: string | null;
  checkedAt: string;
}

const KNOWN_ENDPOINTS: Readonly<Partial<Record<CanonicalAiProvider, string>>> = Object.freeze({
  anthropic: 'https://api.anthropic.com/v1/messages',
  openai: 'https://api.openai.com/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
});

const MODEL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{1,119}$/;

export function normalizeCanonicalProvider(raw: string | undefined): CanonicalAiProvider | null {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return null;
  if (v === 'gemini' || v === 'google') return 'gemini';
  if (v === 'anthropic' || v === 'claude') return 'anthropic';
  if (v === 'openai') return 'openai';
  if (v === 'openrouter') return 'openrouter';
  if (v === 'groq') return 'groq';
  if (v === 'deepseek') return 'deepseek';
  if (v === 'openai_compatible' || v === 'openai-compatible' || v === 'custom') return 'openai_compatible';
  return null;
}

export function getProviderFamily(provider: CanonicalAiProvider): AiProviderFamily {
  if (provider === 'gemini') return 'gemini';
  if (provider === 'anthropic') return 'anthropic';
  return 'openai_compatible';
}

export function formatProviderLabel(provider: CanonicalAiProvider | null, rawProvider?: string): string {
  if (!provider) return rawProvider?.trim() ? 'Unsupported AI provider' : 'Not configured';
  switch (provider) {
    case 'gemini': return 'Gemini';
    case 'anthropic': return 'Anthropic';
    case 'openai': return 'OpenAI';
    case 'openrouter': return 'OpenRouter';
    case 'groq': return 'Groq';
    case 'deepseek': return 'DeepSeek';
    case 'openai_compatible': return rawProvider?.trim() || 'OpenAI-compatible';
  }
}

export function isValidModelIdentifier(model: string): boolean {
  return MODEL_NAME_PATTERN.test(model) && !model.includes('..') && !model.includes('//');
}

function isBlockedIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0) return true; // IETF protocol / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function parseSingleNumericIpv4(host: string): [number, number, number, number] | null {
  // Reject decimal integer (e.g. 2130706433), hex (0x7f000001), or octal-dotted IPv4 bypasses
  if (/^0x[0-9a-f]+$/i.test(host)) {
    const n = Number.parseInt(host, 16);
    if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  }
  if (/^\d+$/.test(host)) {
    const n = Number(host);
    if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  }
  const parts = host.split('.');
  if (parts.length < 2 || parts.length > 4) return null;
  if (!parts.every((p) => /^(0x[0-9a-f]+|\d+)$/i.test(p))) return null;
  const parsedParts = parts.map((p) => {
    if (/^0x/i.test(p)) return Number.parseInt(p, 16);
    if (/^0\d+$/.test(p)) return Number.parseInt(p, 8);
    return Number.parseInt(p, 10);
  });
  if (parsedParts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parsedParts.length === 4) {
    if (parsedParts.some((n) => n > 255)) return null;
    return [parsedParts[0], parsedParts[1], parsedParts[2], parsedParts[3]];
  }
  // Shortened dotted IPv4 like 127.1 or 10.0.1
  if (parsedParts.slice(0, -1).some((n) => n > 255)) return null;
  const tail = parsedParts[parsedParts.length - 1];
  const remaining = 4 - (parsedParts.length - 1);
  if (tail >= Math.pow(256, remaining)) return null;
  const octets = [0, 0, 0, 0];
  for (let i = 0; i < parsedParts.length - 1; i++) octets[i] = parsedParts[i];
  for (let i = 0; i < remaining; i++) {
    octets[3 - i] = (tail >>> (i * 8)) & 255;
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function expandIpv6MappedIpv4(normalized: string): [number, number, number, number] | null {
  const dotted = normalized.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i);
  if (dotted) {
    const octets = [Number(dotted[1]), Number(dotted[2]), Number(dotted[3]), Number(dotted[4])];
    if (octets.every((o) => o >= 0 && o <= 255)) {
      return [octets[0], octets[1], octets[2], octets[3]];
    }
  }
  const hexMapped = normalized.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const hi = Number.parseInt(hexMapped[1], 16);
    const lo = Number.parseInt(hexMapped[2], 16);
    return [(hi >>> 8) & 255, hi & 255, (lo >>> 8) & 255, lo & 255];
  }
  return null;
}

/** Strict SSRF hostname validator blocking local, private, link-local, CGNAT, and encoded IP bypasses. */
export function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h === '::' ||
    h === '0:0:0:0:0:0:0:0' ||
    h === '::1' ||
    h === '0:0:0:0:0:0:0:1'
  ) {
    return true;
  }

  // IPv6 checks (including IPv6-mapped IPv4, ULA fc00::/7, link-local fe80::/10, multicast ff00::/8)
  if (h.includes(':')) {
    const mapped = expandIpv6MappedIpv4(h);
    if (mapped) {
      return isBlockedIpv4Octets(mapped[0], mapped[1]);
    }
    if (
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('fe8') ||
      h.startsWith('fe9') ||
      h.startsWith('fea') ||
      h.startsWith('feb') ||
      h.startsWith('ff') ||
      h.startsWith('::ffff:') ||
      h.startsWith('0:0:0:0:0:ffff:')
    ) {
      return true;
    }
    // Check NAT64 well-known prefix 64:ff9b::
    if (h.startsWith('64:ff9b:')) return true;
    return false;
  }

  const ipv4 = parseSingleNumericIpv4(h);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4[0], ipv4[1]);
  }

  return false;
}

/** Validate custom external HTTPS AI endpoint (zero URL credentials, no private/metadata hosts). */
export function validateExternalAiEndpoint(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'AI endpoint is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'AI endpoint must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'AI endpoint must not embed credentials in the URL.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, reason: 'AI endpoint must not include query parameters or fragments.' };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { ok: false, reason: 'AI endpoint cannot target loopback, private, link-local, or internal addresses.' };
  }
  return { ok: true, url: parsed.toString() };
}

function makeUnconfigured(
  diagnosticCode: AiConfigDiagnosticCode,
  diagnosticMessage: string,
  partial?: { provider?: CanonicalAiProvider | null; rawProvider?: string; model?: string | null },
): ResolvedAiProviderConfig {
  const provider = partial?.provider ?? null;
  return {
    configured: false,
    diagnosticCode,
    diagnosticMessage,
    provider,
    family: provider ? getProviderFamily(provider) : null,
    providerLabel: formatProviderLabel(provider, partial?.rawProvider),
    model: partial?.model ?? null,
    endpoint: null,
    apiKey: null,
    timeoutMs: DEFAULT_AI_LIMITS.defaultTimeoutMs,
    maxOutputTokens: DEFAULT_AI_LIMITS.defaultMaxOutputTokens,
    retryPolicy: DEFAULT_AI_RETRY_POLICY,
  };
}

/**
 * Resolve centralized AI provider config from environment variables.
 * Uses Academy-scoped variables first when `scope === 'academy'`, otherwise shared `AI_*` variables.
 * NEVER falls back to an unverified or hardcoded model name.
 */
export function resolveAiProviderConfig(
  env: AiEnvInput,
  scope: 'academy' | 'shared' = 'academy',
): ResolvedAiProviderConfig {
  const rawProvider = (
    scope === 'academy'
      ? env.ACADEMY_AI_PROVIDER?.trim() || env.AI_PROVIDER?.trim()
      : env.AI_PROVIDER?.trim()
  ) ?? '';
  const rawModel = (
    scope === 'academy'
      ? env.ACADEMY_AI_MODEL?.trim() || env.AI_MODEL?.trim()
      : env.AI_MODEL?.trim()
  ) ?? '';
  const rawEndpoint = (
    scope === 'academy'
      ? env.ACADEMY_AI_ENDPOINT?.trim() || env.AI_ENDPOINT?.trim()
      : env.AI_ENDPOINT?.trim()
  ) ?? '';
  const scopedKey = scope === 'academy' ? env.ACADEMY_AI_API_KEY?.trim() : undefined;
  const sharedKey = env.AI_API_KEY?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();

  if (!rawProvider) {
    return makeUnconfigured(
      'MISSING_PROVIDER',
      scope === 'academy'
        ? 'No AI provider is selected. Explicitly set ACADEMY_AI_PROVIDER (or AI_PROVIDER) and its matching model and credential.'
        : 'No AI provider is selected. Explicitly set AI_PROVIDER, AI_MODEL, and the provider-matching API key.',
    );
  }

  const provider = normalizeCanonicalProvider(rawProvider);
  if (!provider) {
    return makeUnconfigured(
      'UNSUPPORTED_PROVIDER',
      `Unsupported AI provider "${rawProvider.slice(0, 48)}". Supported providers: gemini, anthropic, openai, openrouter, groq, deepseek, openai_compatible.`,
      { rawProvider },
    );
  }

  const family = getProviderFamily(provider);

  // Strict credential isolation:
  // GEMINI_API_KEY may ONLY be used when provider is explicitly 'gemini'.
  const apiKey = (
    scopedKey || (family === 'gemini' ? (sharedKey || geminiKey) : sharedKey)
  )?.trim() || '';

  if (!apiKey) {
    return makeUnconfigured(
      'MISSING_CREDENTIALS',
      family === 'gemini'
        ? `Credentials missing for ${formatProviderLabel(provider)}. Set ${scope === 'academy' ? 'ACADEMY_AI_API_KEY, AI_API_KEY, or GEMINI_API_KEY' : 'AI_API_KEY or GEMINI_API_KEY'}.`
        : `Credentials missing for ${formatProviderLabel(provider)}. Set ${scope === 'academy' ? 'ACADEMY_AI_API_KEY or AI_API_KEY' : 'AI_API_KEY'}. GEMINI_API_KEY is never reused for non-Gemini providers.`,
      { provider, rawProvider, model: rawModel || null },
    );
  }

  if (!rawModel) {
    return makeUnconfigured(
      'MISSING_MODEL',
      `No model is configured for ${formatProviderLabel(provider)}. Explicitly set ${scope === 'academy' ? 'ACADEMY_AI_MODEL (or AI_MODEL)' : 'AI_MODEL'}. Silent model defaults are disabled.`,
      { provider, rawProvider },
    );
  }

  if (!isValidModelIdentifier(rawModel)) {
    return makeUnconfigured(
      'INVALID_MODEL',
      'Configured AI model identifier contains invalid characters or length.',
      { provider, rawProvider },
    );
  }

  let endpoint: string | null = null;
  if (family !== 'gemini') {
    const candidate = rawEndpoint || KNOWN_ENDPOINTS[provider] || '';
    if (!candidate) {
      return makeUnconfigured(
        'MISSING_ENDPOINT',
        `Custom provider ${formatProviderLabel(provider)} requires an explicit HTTPS endpoint (${scope === 'academy' ? 'ACADEMY_AI_ENDPOINT' : 'AI_ENDPOINT'}).`,
        { provider, rawProvider, model: rawModel },
      );
    }
    const checked = validateExternalAiEndpoint(candidate);
    if (!checked.ok) {
      return makeUnconfigured('BLOCKED_ENDPOINT', checked.reason, { provider, rawProvider, model: rawModel });
    }
    endpoint = checked.url;
  }

  return {
    configured: true,
    diagnosticCode: 'OK',
    diagnosticMessage: null,
    provider,
    family,
    providerLabel: formatProviderLabel(provider, rawProvider),
    model: rawModel,
    endpoint,
    apiKey,
    timeoutMs: DEFAULT_AI_LIMITS.defaultTimeoutMs,
    maxOutputTokens: DEFAULT_AI_LIMITS.defaultMaxOutputTokens,
    retryPolicy: DEFAULT_AI_RETRY_POLICY,
  };
}

/** Secret-free public diagnostic snapshot safe for API status endpoints. */
export function toPublicAiDiagnostics(config: ResolvedAiProviderConfig): PublicAiProviderDiagnostics {
  return {
    configured: config.configured,
    diagnosticCode: config.diagnosticCode,
    diagnosticMessage: config.diagnosticMessage,
    provider: config.provider,
    providerLabel: config.providerLabel,
    model: config.configured ? config.model : null,
    limits: {
      defaultTimeoutMs: config.timeoutMs,
      maxOutputTokensCap: DEFAULT_AI_LIMITS.maxOutputTokensCap,
      maxRetries: config.retryPolicy.maxRetries,
    },
  };
}

/** Lightweight configuration health summary (never probes external hosts blindly or leaks keys). */
export function buildAiProviderHealthCheck(config: ResolvedAiProviderConfig, nowIso = new Date().toISOString()): AiProviderHealthResult {
  if (!config.configured) {
    return {
      ok: false,
      status: config.diagnosticCode === 'BLOCKED_ENDPOINT' || config.diagnosticCode === 'UNSUPPORTED_PROVIDER' || config.diagnosticCode === 'INVALID_MODEL'
        ? 'unavailable'
        : 'unconfigured',
      diagnosticCode: config.diagnosticCode,
      provider: config.provider,
      providerLabel: config.providerLabel,
      model: null,
      message: config.diagnosticMessage,
      checkedAt: nowIso,
    };
  }
  return {
    ok: true,
    status: 'ready',
    diagnosticCode: 'OK',
    provider: config.provider,
    providerLabel: config.providerLabel,
    model: config.model,
    message: null,
    checkedAt: nowIso,
  };
}

export function clampTimeoutMs(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return DEFAULT_AI_LIMITS.defaultTimeoutMs;
  }
  return Math.max(1_000, Math.min(DEFAULT_AI_LIMITS.maxTimeoutMs, Math.round(requested)));
}

export function clampMaxOutputTokens(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return DEFAULT_AI_LIMITS.defaultMaxOutputTokens;
  }
  return Math.max(64, Math.min(DEFAULT_AI_LIMITS.maxOutputTokensCap, Math.round(requested)));
}

export function mapHttpStatusToAiError(status: number, providerLabel: string, model: string): AiProviderError {
  if (status === 401 || status === 403) {
    return {
      ok: false,
      code: 'AI_AUTH_ERROR',
      status: 502,
      retryable: false,
      message: `${providerLabel} rejected the configured API credentials. Verify the provider secret.`,
    };
  }
  if (status === 404) {
    return {
      ok: false,
      code: 'AI_MODEL_NOT_FOUND',
      status: 502,
      retryable: false,
      message: `Model "${model}" was not found by ${providerLabel}. Verify the configured model name.`,
    };
  }
  if (status === 429) {
    return {
      ok: false,
      code: 'AI_RATE_LIMITED',
      status: 429,
      retryable: true,
      message: `${providerLabel} rate limit or quota reached. Please try again later.`,
    };
  }
  if (status === 504) {
    return {
      ok: false,
      code: 'AI_TIMEOUT',
      status: 504,
      retryable: true,
      message: `${providerLabel} request timed out.`,
    };
  }
  return {
    ok: false,
    code: 'AI_UPSTREAM_ERROR',
    status: 502,
    retryable: DEFAULT_AI_RETRY_POLICY.retryableStatuses.includes(status),
    message: `${providerLabel} returned HTTP ${status}.`,
  };
}

export function computeRetryDelayMs(attempt: number, policy: AiRetryPolicy = DEFAULT_AI_RETRY_POLICY): number {
  const exp = Math.min(policy.maxDelayMs, policy.baseDelayMs * Math.pow(2, Math.max(0, attempt)));
  return Math.max(0, Math.round(exp));
}

export const MAX_AI_RESPONSE_BYTES = 2 * 1024 * 1024;

export async function fetchWithRetryPolicy(
  url: string,
  init: RequestInit,
  options: {
    timeoutMs?: number;
    policy?: AiRetryPolicy;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<Response> {
  const timeoutMs = clampTimeoutMs(options.timeoutMs);
  const policy = options.policy ?? DEFAULT_AI_RETRY_POLICY;
  const doFetch = options.fetchImpl ?? fetch;

  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= policy.maxRetries; attempt++) {
    try {
      const response = await fetchResponseWithTimeout(
        doFetch,
        url,
        { ...init, redirect: 'manual' },
        { timeoutMs, maxResponseBytes: MAX_AI_RESPONSE_BYTES },
      );
      if (response.status >= 300 && response.status < 400) {
        const redirectErr = new Error('AI endpoint redirect responses are rejected for security reasons.');
        redirectErr.name = 'RedirectBlockedError';
        throw redirectErr;
      }
      lastResponse = response;
      if (!policy.retryableStatuses.includes(response.status) || attempt === policy.maxRetries) {
        return response;
      }
      const delay = computeRetryDelayMs(attempt, policy);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    } catch (err) {
      lastError = err;
      const isNonRetryable =
        err instanceof Error &&
        (err.name === 'AbortError' || err.name === 'RedirectBlockedError' || err instanceof ResponseBodyTooLargeError);
      if (isNonRetryable || attempt === policy.maxRetries) throw err;
      const delay = computeRetryDelayMs(attempt, policy);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error('AI fetch failed.');
}