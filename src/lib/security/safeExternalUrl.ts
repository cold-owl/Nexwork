/**
 * Shared external URL and embedded-media URL sanitizer.
 *
 * Defends against unsafe URI schemes (javascript:, data:, vbscript:, file:, blob:),
 * control-character/whitespace smuggling, embedded URL credentials, protocol-relative
 * open redirects, and unapproved iframe hosts.
 */

export const APPROVED_MEDIA_EMBED_HOSTS: ReadonlySet<string> = new Set([
  'www.youtube-nocookie.com',
  'youtube-nocookie.com',
]);

const ORDINARY_ALLOWED_SCHEMES: ReadonlySet<string> = new Set(['https:', 'http:']);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function stripAndValidateRaw(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (CONTROL_CHAR_RE.test(trimmed)) return null;
  // Reject leading Unicode whitespace or invisible directional overrides masquerading before scheme
  if (/^[\s\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f\u3000\ufeff]+/.test(raw.slice(0, 1)) && CONTROL_CHAR_RE.test(raw)) {
    return null;
  }
  return trimmed;
}

export interface SanitizeExternalUrlOptions {
  allowRelative?: boolean;
  allowedSchemes?: ReadonlySet<string>;
}

/**
 * Validates and canonicalizes an ordinary external link URL.
 * Rejects javascript:, data:, vbscript:, file:, blob:, unknown schemes,
 * protocol-relative URLs (//evil.com), and embedded credentials (user:pass@host).
 */
export function sanitizeExternalUrl(
  raw: string | null | undefined,
  options: SanitizeExternalUrlOptions = {},
): string | null {
  const value = stripAndValidateRaw(raw);
  if (!value) return null;

  // Safe single-leading-slash relative application route (reject //, /\, and encoded tricks)
  if (value.startsWith('/')) {
    if (!options.allowRelative) return null;
    if (value.startsWith('//') || value.startsWith('/\\') || value.includes('\\')) return null;
    try {
      const parsedRel = new URL(value, 'https://draftwork.invalid');
      if (parsedRel.origin !== 'https://draftwork.invalid') return null;
      return `${parsedRel.pathname}${parsedRel.search}${parsedRel.hash}`;
    } catch {
      return null;
    }
  }

  // Decode scheme smuggling checks (e.g., java%0ascript:)
  let candidate = value;
  try {
    const schemeHead = candidate.split(':')[0] ?? '';
    if (schemeHead.includes('%')) {
      const decodedHead = decodeURIComponent(schemeHead);
      if (CONTROL_CHAR_RE.test(decodedHead) || /[^a-zA-Z0-9+.-]/.test(decodedHead)) {
        return null;
      }
      candidate = `${decodedHead}${candidate.slice(schemeHead.length)}`;
    }
  } catch {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const allowedSchemes = options.allowedSchemes ?? ORDINARY_ALLOWED_SCHEMES;
  if (!allowedSchemes.has(parsed.protocol)) return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;

  return parsed.toString();
}

/**
 * Validates and canonicalizes an iframe / media embed URL.
 * Strictly requires HTTPS, zero credentials, and an exact host allowlist match.
 */
export function sanitizeMediaEmbedUrl(
  raw: string | null | undefined,
  allowedHosts: ReadonlySet<string> = APPROVED_MEDIA_EMBED_HOSTS,
): string | null {
  const safe = sanitizeExternalUrl(raw, {
    allowRelative: false,
    allowedSchemes: new Set(['https:']),
  });
  if (!safe) return null;

  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }

  const normalizedHost = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(normalizedHost)) return null;
  if (parsed.port && parsed.port !== '443') return null;

  // For YouTube privacy-enhanced embeds, enforce /embed/<valid-video-id> path
  if (normalizedHost === 'www.youtube-nocookie.com' || normalizedHost === 'youtube-nocookie.com') {
    const match = parsed.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{6,20})$/);
    if (!match) return null;
    return `https://www.youtube-nocookie.com/embed/${match[1]}`;
  }

  return parsed.toString();
}

/**
 * Convenience helper returning a safe href string or undefined (so React omits the href attribute).
 */
export function safeHref(
  raw: string | null | undefined,
  allowRelative = false,
): string | undefined {
  return sanitizeExternalUrl(raw, { allowRelative }) ?? undefined;
}
