export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Constant-time string comparison for hashes, tokens, and webhook signatures.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function createSingleUseTokenMeta(ttlMinutes = 60): Promise<{
  rawToken: string;
  tokenHash: string;
  expiresAt: string;
}> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const rawToken = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
  return { rawToken, tokenHash, expiresAt };
}

/**
 * Non-enumerating password reset response prevents leaking whether an email exists.
 */
export const NON_ENUMERATING_RESET_MESSAGE =
  'If an account matches that email address, a single-use password reset link will be sent once email delivery is configured.';

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'invitation.sent': 'Sent project invitation',
  'invitation.accepted': 'Accepted project invitation',
  'invitation.declined': 'Declined project invitation',
  'invitation.withdrawn': 'Withdrew project invitation',
  'member.role_updated': 'Updated member role',
  'task.dependency_added': 'Added task dependency',
  'task.dependency_removed': 'Removed task dependency',
  'doc.created': 'Created project document',
  'doc.updated': 'Updated project document',
  'adr.created': 'Created architecture decision (ADR)',
  'adr.status_changed': 'Updated ADR status',
  'rfc.created': 'Created technical proposal (RFC)',
  'rfc.status_changed': 'Updated RFC status',
  'github.repo_linked': 'Linked GitHub repository',
  'report.updated': 'Updated moderation report status',
  'privacy.updated': 'Updated privacy & coordination preferences',
  'notifications.updated': 'Updated notification preferences',
};

export const REPORT_TARGET_TYPES = ['project', 'user', 'discussion', 'post', 'comment'] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export function validateReportTarget(targetType: string, targetId: string, reason: string): {
  ok: boolean;
  error?: string;
} {
  if (!REPORT_TARGET_TYPES.includes(targetType as ReportTargetType)) {
    return { ok: false, error: 'Unsupported report target type.' };
  }
  if (!targetId.trim() || targetId.length > 120) {
    return { ok: false, error: 'Provide a valid target identifier.' };
  }
  if (reason.trim().length < 8 || reason.trim().length > 600) {
    return { ok: false, error: 'Provide a brief reason between 8 and 600 characters.' };
  }
  return { ok: true };
}

/**
 * Strips sensitive authentication fields before exporting user data.
 */
export function sanitizeUserForExport(record: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set([
    'passwordHash',
    'password_hash',
    'tokenHash',
    'token_hash',
    'sessionToken',
    'secretHash',
    'secret_hash',
  ]);
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!blocked.has(key)) {
      output[key] = value;
    }
  }
  return output;
}
