const encoder = new TextEncoder();
const MAX_PROXY_IP_AGE_MS = 60_000;

export const TRUSTED_PROXY_IP_HEADERS = {
  ip: 'x-nexwork-proxy-client-ip',
  timestamp: 'x-nexwork-proxy-timestamp',
  signature: 'x-nexwork-proxy-signature',
  hop: 'x-nexwork-proxy-hop',
} as const;

function isSafeIpAddress(value: string): boolean {
  return value.length > 0 &&
    value.length <= 128 &&
    /^[0-9a-fA-F:.]+$/.test(value) &&
    !value.startsWith('.') &&
    !value.endsWith('.');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(value: string): Uint8Array | null {
  if (!/^[a-f0-9]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function canonicalMessage(timestamp: string, method: string, pathname: string, clientIp: string): string {
  return [timestamp, method.toUpperCase(), pathname, clientIp].join('\n');
}

async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return bytesToHex(new Uint8Array(signature));
}

/**
 * Signs an edge-observed client IP for the Pages-to-Worker hop. The signature is
 * bound to method and path, expires quickly, and is useless without the shared secret.
 */
export async function createTrustedProxyIpHeaders(
  secret: string,
  clientIp: string | null | undefined,
  method: string,
  pathname: string,
  nowMs = Date.now(),
): Promise<Headers | null> {
  if (secret.length < 32 || !clientIp || !isSafeIpAddress(clientIp)) return null;
  const timestamp = String(Math.floor(nowMs));
  const signature = await sign(secret, canonicalMessage(timestamp, method, pathname, clientIp));
  return new Headers({
    [TRUSTED_PROXY_IP_HEADERS.ip]: clientIp,
    [TRUSTED_PROXY_IP_HEADERS.timestamp]: timestamp,
    [TRUSTED_PROXY_IP_HEADERS.signature]: signature,
  });
}

/**
 * Verifies signed proxy identity headers. Never falls back to unsigned forwarding
 * headers; callers may instead use the platform's native cf-connecting-ip value.
 */
export async function verifyTrustedProxyIpHeaders(
  headers: Headers,
  secret: string | undefined,
  method: string,
  pathname: string,
  nowMs = Date.now(),
): Promise<string | null> {
  if (!secret || secret.length < 32) return null;
  const clientIp = headers.get(TRUSTED_PROXY_IP_HEADERS.ip)?.trim() ?? '';
  const timestamp = headers.get(TRUSTED_PROXY_IP_HEADERS.timestamp)?.trim() ?? '';
  const signature = headers.get(TRUSTED_PROXY_IP_HEADERS.signature)?.trim() ?? '';
  if (!isSafeIpAddress(clientIp) || !/^[0-9]{13}$/.test(timestamp)) return null;

  const timestampMs = Number(timestamp);
  if (!Number.isSafeInteger(timestampMs) || Math.abs(nowMs - timestampMs) > MAX_PROXY_IP_AGE_MS) return null;

  const provided = hexToBytes(signature);
  if (!provided) return null;
  const expected = hexToBytes(await sign(secret, canonicalMessage(timestamp, method, pathname, clientIp)));
  if (!expected || !timingSafeEqual(provided, expected)) return null;
  return clientIp;
}
