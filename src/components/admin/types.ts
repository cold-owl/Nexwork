export type AdminSection =
  | 'overview'
  | 'users'
  | 'organizations'
  | 'moderation'
  | 'ecosystem'
  | 'economy'
  | 'integrations'
  | 'health'
  | 'security'
  | 'notices'
  | 'analytics';

export interface AdminOverviewData {
  totals: {
    users: number;
    deactivatedUsers?: number;
    demoUsers?: number;
    projects: number;
    communityPosts: number;
    organizations: number;
    opportunities: number;
    openReports: number;
  };
  growth?: {
    usersLast7d: number;
    usersLast30d: number;
    activeUsers24h: number;
    activeUsers7d: number;
    activeSessions: number;
  };
  engagement?: {
    mentorshipRequests: number;
    totalContributions: number;
  };
  network?: {
    spaces: number;
    events: number;
    connections: number;
    openReports: number;
    dmConversations: number;
  };
  marketplace?: {
    serviceListings: number;
    openDisputes: number;
  };
  roleBreakdown?: {
    user: number;
    moderator: number;
    admin: number;
  };
  maturityBreakdown: {
    idea: number;
    active: number;
    established: number;
  };
  verificationBreakdown: {
    maintainerApproved: number;
    automaticallyVerified: number;
    selfReported: number;
  };
  activeNoticesCount: number;
  recentAdminActions?: AuditLogRow[];
}

export interface AdminUserRow {
  id: string;
  username: string;
  display_name?: string;
  displayName?: string;
  email?: string;
  platform_role?: string;
  platformRole?: string;
  availability?: string;
  is_demo?: number;
  isDemo?: boolean;
  email_verified_at?: string | null;
  deactivated_at?: string | null;
  created_at?: string;
  createdAt?: string;
}

export interface AdminSessionRow {
  id: string;
  createdAt: string;
  lastSeenAt?: string | null;
  expiresAt: string;
}

export interface AdminUserDetailData {
  user: {
    id: string;
    username: string;
    display_name: string;
    email: string;
    bio?: string | null;
    location?: string | null;
    platform_role: string;
    availability?: string | null;
    is_demo: number;
    email_verified_at: string | null;
    deactivated_at: string | null;
    created_at: string;
    updated_at?: string | null;
  };
  activity: {
    projectsCount: number;
    postsCount: number;
    contributionsCount: number;
    reportsFiledCount: number;
    activeSessionCount: number;
  };
  restrictions: Array<{
    id: string;
    reason: string;
    restrictionType: 'posting_paused' | 'suspended';
    restrictedByUsername?: string | null;
    restoredAt: string | null;
    createdAt: string;
  }>;
  auditLogs: AuditLogRow[];
}

export interface AdminOrganizationRow {
  id: string;
  slug: string;
  name: string;
  orgType: string;
  memberCount: number;
  teamCount: number;
  projectCount: number;
  createdAt: string;
}

export interface AccountRestrictionRow {
  id: string;
  userId: string;
  reason: string;
  restrictionType: 'posting_paused' | 'suspended';
  restrictedByUsername?: string | null;
  restoredAt: string | null;
  createdAt: string;
}

export interface CoreReportRow {
  id: string;
  reporter_username?: string | null;
  reporterUsername?: string | null;
  reported_type?: string;
  reportedType?: string;
  reported_id?: string;
  reportedId?: string;
  reason: string;
  status: string;
  created_at?: string;
  createdAt?: string;
}

export interface NetworkReportRow {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string;
  status: string;
  createdAt: string;
}

export interface AdminNoticeRow {
  id: string;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'maintenance';
  isActive: boolean;
  createdByUsername?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface WebhookDeliveryRow {
  id: string;
  deliveryId: string;
  eventType?: string;
  event?: string;
  repoFullName?: string;
  signatureValid?: boolean;
  status: string;
  detail?: string;
  receivedAt: string;
}

export interface EmailStatusData {
  configured: boolean;
  provider: string;
  senderConfigured: boolean;
  oauthClientConfigured: boolean;
  refreshTokenConfigured: boolean;
  resendConfigured: boolean;
  requestedScope: string;
  callbackUri: string;
  fromAddress: string | null;
  fromName: string | null;
  appPublicUrl: string | null;
  message: string;
  testingModeNote: string;
  lastTestEmail?: {
    status: 'sent' | 'failed';
    provider: string | null;
    recipientDomain: string | null;
    createdAt: string;
    actorUsername: string | null;
  } | null;
}

export interface SystemHealthData {
  status: 'healthy' | 'degraded';
  runtime: string;
  environment: string;
  sessionTransport: string;
  database: {
    connected: boolean;
    latencyMs: number;
    appliedMigrations: number;
    latestMigration: string | null;
    tableCount: number;
  };
  activeSessions: number;
  bindings: Record<string, boolean>;
  checkedAt: string;
}

export interface AuditLogRow {
  id: string;
  actor_username?: string | null;
  actorUsername?: string | null;
  action: string;
  target_type?: string;
  targetType?: string;
  target_id?: string;
  targetId?: string;
  metadata_json?: string | null;
  metadataJson?: string | null;
  created_at?: string;
  createdAt?: string;
}

export interface SecurityEventsData {
  summary: {
    activeRestrictions: number;
    activeSessions: number;
    gmailLaunchTicketsIssued: number;
  };
  events: AuditLogRow[];
}
