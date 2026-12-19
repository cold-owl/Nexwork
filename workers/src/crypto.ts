/**
 * Pure Web Crypto password hashing, session token generation, and constant-time comparison.
 * Compatible with Cloudflare Workers (workerd) and Node.js 22+ with zero node:crypto dependency.
 *
 * Hash format (versioned for future algorithm upgrades):
 *   pbkdf2-sha256$<iterations>$<salt-base64url>$<derived-key-base64url>
 *
 * Cloudflare Workers Web Crypto enforces a maximum of 100,000 PBKDF2 iterations in deriveBits.
 * When Workers supports higher iteration counts or Argon2id/scrypt natively, bump
 * PBKDF2_ITERATIONS (or add a new prefix) and trigger progressive upgrades via needsRehash().
 */

export const PBKDF2_PREFIX = 'pbkdf2-sha256';
export const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_KEY_BITS = 256; // 32 bytes
const MIN_ACCEPTED_ITERATIONS = 10_000;
const MAX_ACCEPTED_ITERATIONS = 100_000;

const encoder = new TextEncoder();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9\-_]+$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  // Copy salt into a fresh ArrayBuffer-backed Uint8Array for strict TS BufferSource compatibility
  const saltBuffer = new Uint8Array(salt.byteLength);
  saltBuffer.set(salt);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBuffer,
      iterations,
    },
    keyMaterial,
    DERIVED_KEY_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  if (iterations < MIN_ACCEPTED_ITERATIONS || iterations > MAX_ACCEPTED_ITERATIONS) {
    throw new Error(`PBKDF2 iterations must be between ${MIN_ACCEPTED_ITERATIONS} and ${MAX_ACCEPTED_ITERATIONS}.`);
  }
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt, iterations);
  return `${PBKDF2_PREFIX}$${iterations}$${bytesToBase64Url(salt)}$${bytesToBase64Url(derived)}`;
}

export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  if (!storedHash || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const [prefix, iterRaw, saltB64, expectedB64] = parts;
  if (prefix !== PBKDF2_PREFIX) return false;

  const iterations = Number(iterRaw);
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_ACCEPTED_ITERATIONS ||
    iterations > MAX_ACCEPTED_ITERATIONS
  ) {
    return false;
  }

  const salt = base64UrlToBytes(saltB64);
  const expected = base64UrlToBytes(expectedB64);
  if (!salt || !expected || salt.length < SALT_BYTES || expected.length !== DERIVED_KEY_BITS / 8) {
    return false;
  }

  const derived = await derivePbkdf2(password, salt, iterations);
  return timingSafeEqualBytes(derived, expected);
}

export function needsRehash(storedHash: string | null): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== PBKDF2_PREFIX) return true;
  const iterations = Number(parts[1]);
  return !Number.isInteger(iterations) || iterations < PBKDF2_ITERATIONS;
}

export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function randomId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
