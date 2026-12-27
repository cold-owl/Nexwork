/**
 * Shared environment-aware runtime configuration & origin validation.
 *
 * Pure Web-standard TypeScript (zero Node.js / DOM dependencies) so Express,
 * Cloudflare Workers, Cloudflare Pages Functions, and tests share one strict
 * source of truth for origin allowlists, URL validation, and startup checks.
 *
 * Security invariants:
 * - Zero hardcoded personal emails, staging URLs, or production hostnames.
 * - Rejects wildcard `*`, `null`, malformed URLs, paths, or trailing slashes in origin allowlists.
 * - Never falls back from staging/preview to production origins.
 * - Fails explicitly with actionable messages when required production config is absent.
 */

export type RuntimeEnvironment = 'development' | 'test' | 'staging' | 'production';

export interface ConfigValidationIssue {
  key: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ConfigValidationResult {
  ok: boolean;
  environment: RuntimeEnvironment;
  allowedOrigins: string[];
  appPublicUrl: string | null;
  emailFromAddress: string | null;
  issues: ConfigValidationIssue[];
}

export function normalizeEnvironment(raw: string | undefined | null): RuntimeEnvironment {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'production' || value === 'prod') return 'production';
  if (value === 'staging' || value === 'stage') return 'staging';
  if (value === 'test' || value === 'testing') return 'test';
  return 'development';
}

export function parseExactOrigin(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    // Reject paths, queries, fragments, or trailing slashes (origin-only check)
    if (parsed.origin !== trimmed) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseExactOriginList(
  raw: string | undefined | null,
  options?: { requireHttps?: boolean },
): { origins: string[]; invalidEntries: string[] } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { origins: [], invalidEntries: [] };
  }
  const seen = new Set<string>();
  const invalidEntries: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const origin = parseExactOrigin(trimmed);
    if (!origin) {
      invalidEntries.push(trimmed);
      continue;
    }
    if (options?.requireHttps) {
      const parsed = new URL(origin);
      const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (parsed.protocol !== 'https:' && !isLoopback) {
        invalidEntries.push(trimmed);
        continue;
      }
    }
    seen.add(origin);
  }
  return { origins: [...seen], invalidEntries };
}

export function isValidAbsoluteHttpUrl(
  raw: string | undefined | null,
  options?: { requireHttps?: boolean },
): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.username || parsed.password) return false;
    if (options?.requireHttps) {
      const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      return parsed.protocol === 'https:' || (isLoopback && parsed.protocol === 'http:');
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizePublicUrl(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!isValidAbsoluteHttpUrl(trimmed)) return null;
  return trimmed;
}

export function isValidEmailAddress(raw: string | undefined | null): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 254 || /[\r\n]/.test(trimmed)) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(trimmed);
}

/**
 * Validates backend runtime configuration cleanly without throwing in development/test.
 * In production/staging, missing or malformed security-critical origin values are reported
 * as `severity: 'error'` so callers can fail loudly at startup instead of falling back to
 * unsafe or cross-environment defaults.
 */
export function validateRuntimeConfig(env: {
  NODE_ENV?: string;
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  APP_PUBLIC_URL?: string;
  EMAIL_FROM_ADDRESS?: string;
  EMAIL_PROVIDER?: string;
  GMAIL_REDIRECT_URI?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_TOKEN_ENCRYPTION_KEY?: string;
  GITHUB_OAUTH_CALLBACK_URI?: string;
}): ConfigValidationResult {
  const environment = normalizeEnvironment(env.ENVIRONMENT ?? env.NODE_ENV);
  const isStrict = environment === 'production' || environment === 'staging';
  const issues: ConfigValidationIssue[] = [];

  const parsedOrigins = parseExactOriginList(env.ALLOWED_ORIGINS, { requireHttps: isStrict });
  for (const invalid of parsedOrigins.invalidEntries) {
    issues.push({
      key: 'ALLOWED_ORIGINS',
      severity: isStrict ? 'error' : 'warning',
      message: `Invalid origin entry "${invalid}" in ALLOWED_ORIGINS (must be an exact scheme://host[:port] origin without wildcards or trailing slashes).`,
    });
  }

  const appPublicUrl = normalizePublicUrl(env.APP_PUBLIC_URL);
  if (env.APP_PUBLIC_URL?.trim() && !appPublicUrl) {
    issues.push({
      key: 'APP_PUBLIC_URL',
      severity: isStrict ? 'error' : 'warning',
      message: 'APP_PUBLIC_URL must be a valid http(s) URL without credentials.',
    });
  } else if (isStrict && !appPublicUrl) {
    issues.push({
      key: 'APP_PUBLIC_URL',
      severity: 'error',
      message: `APP_PUBLIC_URL is required in ${environment} environments.`,
    });
  }

  const allowedSet = new Set<string>(parsedOrigins.origins);
  if (appPublicUrl) {
    try {
      const origin = new URL(appPublicUrl).origin;
      allowedSet.add(origin);
    } catch {
      // Already handled above
    }
  }

  if (isStrict && allowedSet.size === 0) {
    issues.push({
      key: 'ALLOWED_ORIGINS',
      severity: 'error',
      message: `At least one explicit origin must be configured via ALLOWED_ORIGINS or APP_PUBLIC_URL in ${environment}.`,
    });
  }

  const emailProvider = (env.EMAIL_PROVIDER ?? '').trim().toLowerCase();
  const emailFromAddress = env.EMAIL_FROM_ADDRESS?.trim() || null;
  if (emailFromAddress && !isValidEmailAddress(emailFromAddress)) {
    issues.push({
      key: 'EMAIL_FROM_ADDRESS',
      severity: 'error',
      message: 'EMAIL_FROM_ADDRESS must be a valid email address.',
    });
  }
  if (emailProvider === 'gmail' || emailProvider === 'resend') {
    if (!emailFromAddress) {
      issues.push({
        key: 'EMAIL_FROM_ADDRESS',
        severity: isStrict ? 'error' : 'warning',
        message: `EMAIL_FROM_ADDRESS is required when EMAIL_PROVIDER=${emailProvider}.`,
      });
    }
    if (emailProvider === 'gmail' && env.GMAIL_REDIRECT_URI?.trim()) {
      if (!isValidAbsoluteHttpUrl(env.GMAIL_REDIRECT_URI, { requireHttps: isStrict })) {
        issues.push({
          key: 'GMAIL_REDIRECT_URI',
          severity: 'error',
          message: 'GMAIL_REDIRECT_URI must be a valid absolute URL (https required in production/staging).',
        });
      }
    }
  }

  const hasGithubCreds = Boolean(env.GITHUB_CLIENT_ID?.trim() || env.GITHUB_CLIENT_SECRET?.trim());
  if (hasGithubCreds) {
    if (!env.GITHUB_CLIENT_ID?.trim() || !env.GITHUB_CLIENT_SECRET?.trim()) {
      issues.push({
        key: 'GITHUB_CLIENT_SECRET',
        severity: 'warning',
        message: 'Both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are required to enable GitHub OAuth.',
      });
    }
    if (env.GITHUB_OAUTH_CALLBACK_URI?.trim() && !isValidAbsoluteHttpUrl(env.GITHUB_OAUTH_CALLBACK_URI, { requireHttps: isStrict })) {
      issues.push({
        key: 'GITHUB_OAUTH_CALLBACK_URI',
        severity: 'error',
        message: 'GITHUB_OAUTH_CALLBACK_URI must be a valid absolute URL (https required in production/staging).',
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    ok: !hasErrors,
    environment,
    allowedOrigins: [...allowedSet],
    appPublicUrl,
    emailFromAddress,
    issues,
  };
}

/**
 * Resolves an upstream proxy origin strictly from environment configuration.
 * Never falls back silently to a hardcoded production hostname.
 */
export function resolveConfiguredUpstreamOrigin(env: {
  DRAFTWORK_API_ORIGIN?: string;
  ALLOWED_UPSTREAM_ORIGINS?: string;
  ENVIRONMENT?: string;
}):
  | { ok: true; origin: string }
  | { ok: false; code: 'UPSTREAM_NOT_CONFIGURED' | 'UPSTREAM_NOT_ALLOWLISTED' | 'UPSTREAM_INVALID'; error: string } {
  const environment = normalizeEnvironment(env.ENVIRONMENT);
  const requireHttps = environment === 'production' || environment === 'staging';

  const rawTarget = env.DRAFTWORK_API_ORIGIN?.trim().replace(/\/+$/, '');
  if (!rawTarget) {
    return {
      ok: false,
      code: 'UPSTREAM_NOT_CONFIGURED',
      error: 'API proxy upstream is not configured (set DRAFTWORK_API_ORIGIN and ALLOWED_UPSTREAM_ORIGINS).',
    };
  }

  const targetOrigin = parseExactOrigin(rawTarget);
  if (!targetOrigin) {
    return {
      ok: false,
      code: 'UPSTREAM_INVALID',
      error: 'DRAFTWORK_API_ORIGIN must be an exact scheme://host[:port] origin.',
    };
  }

  if (requireHttps) {
    const parsed = new URL(targetOrigin);
    const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !isLoopback) {
      return {
        ok: false,
        code: 'UPSTREAM_INVALID',
        error: 'DRAFTWORK_API_ORIGIN must use https:// in production and staging environments.',
      };
    }
  }

  const { origins: allowlist } = parseExactOriginList(env.ALLOWED_UPSTREAM_ORIGINS, { requireHttps });
  if (allowlist.length === 0) {
    return {
      ok: false,
      code: 'UPSTREAM_NOT_ALLOWLISTED',
      error: 'API proxy upstream allowlist is empty (set ALLOWED_UPSTREAM_ORIGINS).',
    };
  }

  if (!allowlist.includes(targetOrigin)) {
    return {
      ok: false,
      code: 'UPSTREAM_NOT_ALLOWLISTED',
      error: 'Configured DRAFTWORK_API_ORIGIN is not included in ALLOWED_UPSTREAM_ORIGINS.',
    };
  }

  return { ok: true, origin: targetOrigin };
}
