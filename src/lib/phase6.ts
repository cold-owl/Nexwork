export interface NotificationPreferences {
  invitations: boolean;
  taskAssignments: boolean;
  discussionReplies: boolean;
  mentions: boolean;
  contributionReviews: boolean;
  teamUpdates: boolean;
  emailDigest: boolean;
  securityAlerts: true; // Essential security alerts are locked ON and cannot be disabled.
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  invitations: true,
  taskAssignments: true,
  discussionReplies: true,
  mentions: true,
  contributionReviews: true,
  teamUpdates: true,
  emailDigest: false,
  securityAlerts: true,
};

export function normalizeNotificationPreferences(
  patch: Partial<Record<keyof NotificationPreferences, boolean>>
): NotificationPreferences {
  return {
    invitations: patch.invitations ?? DEFAULT_NOTIFICATION_PREFERENCES.invitations,
    taskAssignments: patch.taskAssignments ?? DEFAULT_NOTIFICATION_PREFERENCES.taskAssignments,
    discussionReplies: patch.discussionReplies ?? DEFAULT_NOTIFICATION_PREFERENCES.discussionReplies,
    mentions: patch.mentions ?? DEFAULT_NOTIFICATION_PREFERENCES.mentions,
    contributionReviews: patch.contributionReviews ?? DEFAULT_NOTIFICATION_PREFERENCES.contributionReviews,
    teamUpdates: patch.teamUpdates ?? DEFAULT_NOTIFICATION_PREFERENCES.teamUpdates,
    emailDigest: patch.emailDigest ?? DEFAULT_NOTIFICATION_PREFERENCES.emailDigest,
    securityAlerts: true,
  };
}

export interface GroupableNotification {
  id: string;
  type: string;
  content: string;
  createdAt: string;
  readAt?: string | null;
  linkPath?: string | null;
}

export interface GroupedNotificationBucket {
  key: string;
  label: string;
  unreadCount: number;
  items: GroupableNotification[];
}

const NOTIFICATION_GROUP_LABELS: Record<string, string> = {
  invitation: 'Invitations',
  task_assignment: 'Task Assignments',
  discussion_reply: 'Discussion Replies',
  contribution_approval: 'Contribution Reviews',
  mention: 'Mentions',
  system: 'System & Security',
};

export function groupNotifications(items: GroupableNotification[]): GroupedNotificationBucket[] {
  const buckets = new Map<string, GroupedNotificationBucket>();
  for (const item of items) {
    const key = item.type || 'system';
    const existing = buckets.get(key) ?? {
      key,
      label: NOTIFICATION_GROUP_LABELS[key] ?? 'Other updates',
      unreadCount: 0,
      items: [],
    };
    existing.items.push(item);
    if (!item.readAt) existing.unreadCount += 1;
    buckets.set(key, existing);
  }
  return Array.from(buckets.values()).sort((a, b) => b.unreadCount - a.unreadCount || a.label.localeCompare(b.label));
}

/**
 * Formats an ISO UTC timestamp in the user's chosen IANA timezone without mutating stored timestamps.
 */
export function formatZonedDateTime(isoTimestamp: string, timezone = 'UTC'): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(date);
  }
}

export const COMMON_TIMEZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
] as const;

export function formatAsyncUpdateSummary(update: {
  completedSummary: string;
  workingOnSummary: string;
  blockedSummary: string;
  needsHelp: boolean;
}): string {
  const parts: string[] = [];
  if (update.completedSummary.trim()) parts.push(`Done: ${update.completedSummary.trim()}`);
  if (update.workingOnSummary.trim()) parts.push(`Next: ${update.workingOnSummary.trim()}`);
  if (update.blockedSummary.trim()) parts.push(`Blocked: ${update.blockedSummary.trim()}`);
  if (update.needsHelp) parts.push('[Help needed]');
  return parts.join(' • ');
}

export function buildExternalWebhookPayload(
  provider: 'discord' | 'slack' | 'generic',
  event: { title: string; summary: string; url?: string }
): Record<string, unknown> {
  const line = event.url ? `${event.title} — ${event.summary} (${event.url})` : `${event.title} — ${event.summary}`;
  if (provider === 'discord') {
    return { content: line };
  }
  if (provider === 'slack') {
    return { text: line };
  }
  return {
    event: event.title,
    summary: event.summary,
    url: event.url ?? null,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Recommended real-time strategy for Cloudflare Workers + D1 scale:
 * lightweight conditional polling (60s active tab, paused when hidden) avoids
 * Durable Object billing overhead while staying honest about delivery latency.
 */
export const REALTIME_POLLING_INTERVAL_MS = 60_000;
