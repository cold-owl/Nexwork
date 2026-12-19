import { constantTimeEqual, sha256Hex } from './phase5.ts';

export interface ParsedGithubRepo {
  owner: string;
  repo: string;
  canonicalUrl: string;
}

/**
 * Safely parses a GitHub repository URL (`https://github.com/owner/repo`)
 * and rejects non-GitHub hosts or malformed paths.
 */
export function parseGithubRepoUrl(raw: string): ParsedGithubRepo | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') {
      return null;
    }
    const parts = url.pathname.replace(/\.git$/i, '').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1];
    if (!/^[A-Za-z0-9_.-]{1,39}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
      return null;
    }
    return {
      owner,
      repo,
      canonicalUrl: `https://github.com/${owner}/${repo}`,
    };
  } catch {
    return null;
  }
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function generatePkceChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

export function buildGithubOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope?: string;
}): string {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', params.scope ?? 'read:user user:email');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/**
 * Verifies GitHub `X-Hub-Signature-256` webhook signatures using HMAC-SHA256
 * and constant-time comparison to prevent timing side-channels.
 */
export async function verifyGithubWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string | null | undefined
): Promise<boolean> {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const providedHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const computedHex = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return constantTimeEqual(computedHex, providedHex);
}

/**
 * Honest contribution verification rule:
 * Pasted URLs alone NEVER auto-verify a contribution. Only cryptographically verified
 * server-side provider webhooks/API syncs or explicit maintainer review can upgrade status.
 */
export function classifyContributionEvidence(input: {
  evidenceUrl?: string | null;
  syncedFromGithubWebhook: boolean;
  maintainerApproved: boolean;
}): {
  verificationStatus: 'self_reported' | 'automatically_verified' | 'maintainer_approved';
  reason: string;
} {
  if (input.maintainerApproved) {
    return {
      verificationStatus: 'maintainer_approved',
      reason: 'Approved explicitly by a project maintainer.',
    };
  }
  if (input.syncedFromGithubWebhook) {
    return {
      verificationStatus: 'automatically_verified',
      reason: 'Verified via authenticated GitHub webhook / API sync.',
    };
  }
  return {
    verificationStatus: 'self_reported',
    reason: input.evidenceUrl
      ? 'URL recorded as evidence only. A pasted URL cannot auto-verify authorship; maintainer review or GitHub OAuth sync is required.'
      : 'Self-reported contribution pending maintainer review.',
  };
}

export async function hashOAuthState(rawState: string): Promise<string> {
  return sha256Hex(rawState);
}
