import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  LayoutDashboard,
  Mail,
  Megaphone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';

const AdminUsersPanel = lazy(() =>
  import('../components/admin/AdminUsersPanel').then((m) => ({ default: m.AdminUsersPanel })),
);
const AdminOrganizationsPanel = lazy(() =>
  import('../components/admin/AdminOrganizationsPanel').then((m) => ({ default: m.AdminOrganizationsPanel })),
);
const AdminModerationPanel = lazy(() =>
  import('../components/admin/AdminModerationPanel').then((m) => ({ default: m.AdminModerationPanel })),
);
const AdminEcosystemPanel = lazy(() =>
  import('../components/admin/AdminEcosystemPanel').then((m) => ({ default: m.AdminEcosystemPanel })),
);
const AdminEconomyPanel = lazy(() =>
  import('../components/admin/AdminEconomyPanel').then((m) => ({ default: m.AdminEconomyPanel })),
);
const AdminNoticesPanel = lazy(() =>
  import('../components/admin/AdminNoticesPanel').then((m) => ({ default: m.AdminNoticesPanel })),
);
const AdminHealthPanel = lazy(() =>
  import('../components/admin/AdminSystemPanel').then((m) => ({ default: m.AdminHealthPanel })),
);
const AdminIntegrationsPanel = lazy(() =>
  import('../components/admin/AdminSystemPanel').then((m) => ({ default: m.AdminIntegrationsPanel })),
);
const AdminSecurityPanel = lazy(() =>
  import('../components/admin/AdminSystemPanel').then((m) => ({ default: m.AdminSecurityPanel })),
);
import type {
  AdminOverviewData,
  AdminSection,
  AuditLogRow,
  EmailStatusData,
  SecurityEventsData,
  SystemHealthData,
  WebhookDeliveryRow,
} from '../components/admin/types';

interface NavGroup {
  label: string;
  items: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'users', label: 'Users & roles', icon: Users },
      { id: 'organizations', label: 'Organizations', icon: Building2 },
      { id: 'moderation', label: 'Moderation', icon: ShieldAlert },
      { id: 'ecosystem', label: 'Ecosystem', icon: ShieldCheck },
      { id: 'economy', label: 'Economy', icon: Activity },
      { id: 'notices', label: 'Notices', icon: Megaphone },
    ],
  },
  {
    label: 'Platform',
    items: [
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'integrations', label: 'Email', icon: Mail },
      { id: 'health', label: 'Health', icon: Activity },
      { id: 'security', label: 'Audit', icon: ShieldCheck },
    ],
  },
];

const SECTION_META: Record<AdminSection, { title: string; subtitle: string }> = {
  overview: {
    title: 'Control Center',
    subtitle: 'Operational snapshot across accounts, projects, Draftwork Network, and platform queues.',
  },
  users: {
    title: 'Users & roles',
    subtitle: 'Search accounts, inspect sessions, manage roles, and apply moderation restrictions.',
  },
  organizations: {
    title: 'Organizations',
    subtitle: 'Read-only oversight of organizations, teams, members, and linked projects.',
  },
  moderation: {
    title: 'Moderation & safety',
    subtitle: 'Review platform reports, Draftwork Network safety escalations, and marketplace disputes.',
  },
  ecosystem: {
    title: 'Ecosystem & reputation',
    subtitle: 'Moderate challenge disputes, ecosystem reports, and issue audited compensating reputation reversals.',
  },
  economy: {
    title: 'Economy & Commerce',
    subtitle: 'Manage Draftwork Points (DP), inspect Professional Reputation (PR), and review Draftwork Commerce status.',
  },
  notices: {
    title: 'Announcements',
    subtitle: 'Publish, archive, and manage global notices shown to signed-in and visiting members.',
  },
  analytics: {
    title: 'Platform analytics',
    subtitle: 'Aggregate, privacy-conscious breakdowns of maturity, verification, roles, and Network activity.',
  },
  integrations: {
    title: 'Integrations & email',
    subtitle: 'Verify non-secret email delivery status, Gmail sender authorization, and provider readiness.',
  },
  health: {
    title: 'Health & webhooks',
    subtitle: 'Monitor database connectivity, migration ledger state, runtime bindings, and webhook deliveries.',
  },
  security: {
    title: 'Audit & security',
    subtitle: 'Inspect privileged action logs, active sessions, restrictions, and HTTP header posture.',
  },
};

function DistributionRow({ label, count, total }: { label: string; count: number; total: number }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-secondary">{label}</span>
        <span className="font-mono text-ink tabular-nums">
          {count} <span className="text-ink-muted">({pct}%)</span>
        </span>
      </div>
      <div className="h-1.5 w-full bg-[var(--sketch-outline)]/15 overflow-hidden">
        <div className="h-full bg-accent-solid transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Operations Control Deck — Central Nexus L3.
 * Runs directly inside the unified ArchitecturalRoomStage without a duplicate page shell,
 * top bar, or SaaS sidebar. All 11 administrative disciplines remain accessible via open
 * drafting tabs and hairline ledger tables with server-side RBAC enforcement.
 */
export default function AdminPage() {
  const { user } = useAuth();
  const [section, setSection] = useState<AdminSection>('overview');

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [integrationsHealth, setIntegrationsHealth] = useState<Record<string, string> | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailStatusData | null>(null);
  const [systemHealth, setSystemHealth] = useState<SystemHealthData | null>(null);
  const [webhooks, setWebhooks] = useState<WebhookDeliveryRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPrivileged = Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));
  const isAdmin = user?.platformRole === 'admin';

  useEffect(() => {
    updatePageSeo({
      title: 'Admin Control Center',
      description: 'Dedicated internal administration, moderation, analytics, and security governance workspace.',
      robots: 'noindex,nofollow',
    });
  }, []);

  const loadAll = useCallback(async () => {
    if (!isPrivileged) return;
    setLoading(true);
    setError(null);
    try {
      const [ov, hl, em, sys, wh, aud, sec] = await Promise.all([
        apiRequest<AdminOverviewData>('/api/admin/overview'),
        apiRequest<Record<string, string>>('/api/integrations/health').catch(() => null),
        apiRequest<EmailStatusData>('/api/admin/email-status').catch(() => null),
        apiRequest<SystemHealthData>('/api/admin/system-health').catch(() => null),
        apiRequest<{ deliveries: WebhookDeliveryRow[] }>('/api/admin/webhooks/history').catch(() => ({ deliveries: [] })),
        apiRequest<{ logs: AuditLogRow[] }>('/api/admin/audit-logs').catch(() => ({ logs: [] })),
        apiRequest<SecurityEventsData>('/api/admin/security-events').catch(() => null),
      ]);
      setOverview(ov);
      setIntegrationsHealth(hl);
      setEmailStatus(em);
      setSystemHealth(sys);
      setWebhooks(wh.deliveries ?? []);
      setAuditLogs(aud.logs ?? []);
      setSecurityEvents(sec);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin control center.');
    } finally {
      setLoading(false);
    }
  }, [isPrivileged]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  if (!user) {
    return (
      <div className="max-w-[520px] mx-auto px-4 py-10 lg:py-14">
        <div className="drafting-plate px-6 sm:px-8 py-8 space-y-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-muted">
            Central Nexus · L3 Operations Control Deck
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Sign in required</h1>
          <p className="text-sm text-ink-secondary">
            The Draftwork Operations Control Deck requires an authorized moderator or administrator session.
          </p>
          <div className="pt-1">
            <LinkButton to="/login?next=/admin">Sign in</LinkButton>
          </div>
        </div>
      </div>
    );
  }

  if (!isPrivileged) {
    return (
      <div className="max-w-[520px] mx-auto px-4 py-10 lg:py-14">
        <div className="drafting-plate px-6 sm:px-8 py-8 space-y-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-muted">
            Clearance Required · {user.platformRole}
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Restricted deck</h1>
          <p className="text-sm text-ink-secondary">
            Your account role (<span className="font-mono">{user.platformRole}</span>) does not have moderator or administrator clearance. All administrative endpoints are enforced server-side.
          </p>
          <div className="pt-2">
            <LinkButton to="/dashboard" variant="secondary">Return to dashboard</LinkButton>
          </div>
        </div>
      </div>
    );
  }

  const openTotalReports = (overview?.totals.openReports ?? 0) + (overview?.network?.openReports ?? 0);
  const maturityTotal =
    (overview?.maturityBreakdown.idea ?? 0) +
    (overview?.maturityBreakdown.active ?? 0) +
    (overview?.maturityBreakdown.established ?? 0);
  const verificationTotal =
    (overview?.verificationBreakdown.maintainerApproved ?? 0) +
    (overview?.verificationBreakdown.automaticallyVerified ?? 0) +
    (overview?.verificationBreakdown.selfReported ?? 0);
  const rolesTotal =
    (overview?.roleBreakdown?.user ?? 0) +
    (overview?.roleBreakdown?.moderator ?? 0) +
    (overview?.roleBreakdown?.admin ?? 0);

  return (
    <div className="w-full space-y-6" data-testid="admin-control-deck">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--sketch-outline)]/30 pb-4">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-muted">
            {user.platformRole} · @{user.username}
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink mt-0.5">
            {SECTION_META[section].title}
          </h1>
          <p className="mt-1 text-sm text-ink-secondary max-w-2xl">
            {SECTION_META[section].subtitle}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={loading}
          onClick={loadAll}
          aria-label="Refresh admin data"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      <nav
        aria-label="Admin sections"
        className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-[var(--sketch-outline)]/22 pb-0.5"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-muted mr-1 whitespace-nowrap shrink-0">
              {group.label}
            </span>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`inline-flex items-center gap-1.5 pb-2 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-accent text-ink'
                      : 'border-transparent text-ink-secondary hover:text-ink hover:border-[var(--sketch-outline)]/40'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 text-ink-muted" />
                  <span>{item.label}</span>
                  {item.id === 'moderation' && openTotalReports > 0 ? (
                    <span className="font-mono text-[10px] text-accent tabular-nums">
                      ({openTotalReports})
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

      {section === 'overview' ? (
        <div className="space-y-6">
          {overview ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-x-5 gap-y-2">
                {[
                  ['Active users', overview.totals.users],
                  ['Projects', overview.totals.projects],
                  ['Posts', overview.totals.communityPosts],
                  ['Network spaces', overview.network?.spaces ?? 0],
                  ['Open reports', openTotalReports],
                  ['Active notices', overview.activeNoticesCount],
                ].map(([label, val]) => (
                  <div key={String(label)} className="border-b border-[var(--sketch-outline)]/25 py-3">
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">{label}</p>
                    <p className="mt-1 text-2xl font-bold font-mono text-ink tabular-nums">{val}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-4">
                <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-3">
                  <h2 className="font-display text-sm font-bold text-ink">Action queues</h2>
                  <ul className="divide-y divide-line text-xs">
                    <li className="py-2 flex items-center justify-between">
                      <span className="text-ink-secondary">Platform reports</span>
                      <button type="button" onClick={() => setSection('moderation')} className="font-mono text-ink hover:text-accent tabular-nums cursor-pointer">
                        {overview.totals.openReports} open
                      </button>
                    </li>
                    <li className="py-2 flex items-center justify-between">
                      <span className="text-ink-secondary">Network safety</span>
                      <button type="button" onClick={() => setSection('moderation')} className="font-mono text-ink hover:text-accent tabular-nums cursor-pointer">
                        {overview.network?.openReports ?? 0} open
                      </button>
                    </li>
                    <li className="py-2 flex items-center justify-between">
                      <span className="text-ink-secondary">Marketplace disputes</span>
                      <button type="button" onClick={() => setSection('moderation')} className="font-mono text-ink hover:text-accent tabular-nums cursor-pointer">
                        {overview.marketplace?.openDisputes ?? 0} open
                      </button>
                    </li>
                    <li className="py-2 flex items-center justify-between">
                      <span className="text-ink-secondary">Email delivery</span>
                      <button type="button" onClick={() => setSection('integrations')} className="font-mono text-ink hover:text-accent cursor-pointer">
                        {emailStatus?.configured ? 'ready' : 'setup needed'}
                      </button>
                    </li>
                  </ul>
                </section>

                <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-3">
                  <h2 className="font-display text-sm font-bold text-ink">Draftwork Network</h2>
                  <dl className="divide-y divide-line text-xs">
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Accepted connections</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.network?.connections ?? 0}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Conversations</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.network?.dmConversations ?? 0}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Community events</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.network?.events ?? 0}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Organizations</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.totals.organizations}</dd>
                    </div>
                  </dl>
                </section>

                <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-3">
                  <h2 className="font-display text-sm font-bold text-ink">System posture</h2>
                  <dl className="divide-y divide-line text-xs">
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Health status</dt>
                      <dd className="font-mono text-ink">{systemHealth?.status ?? '—'}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">DB latency</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {systemHealth ? `${systemHealth.database.latencyMs} ms` : '—'}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Migrations</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {systemHealth?.database.appliedMigrations ?? '—'}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Session mode</dt>
                      <dd className="font-mono text-ink">{systemHealth?.sessionTransport ?? 'dual'}</dd>
                    </div>
                  </dl>
                </section>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-4">
                <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-3">
                  <h2 className="font-display text-sm font-bold text-ink">Growth &amp; engagement</h2>
                  <dl className="divide-y divide-line text-xs">
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">New users (7d / 30d)</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {overview.growth?.usersLast7d ?? 0} / {overview.growth?.usersLast30d ?? 0}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Active users (24h / 7d)</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {overview.growth?.activeUsers24h ?? 0} / {overview.growth?.activeUsers7d ?? 0}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Active sessions</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.growth?.activeSessions ?? 0}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Total contributions</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.engagement?.totalContributions ?? 0}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-ink-secondary">Mentorship requests</dt>
                      <dd className="font-mono text-ink tabular-nums">{overview.engagement?.mentorshipRequests ?? 0}</dd>
                    </div>
                  </dl>
                </section>

                <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-bold text-ink">Recent admin actions</h2>
                    <button
                      type="button"
                      onClick={() => setSection('security')}
                      className="text-xs font-mono text-ink-muted hover:text-ink cursor-pointer"
                    >
                      View log
                    </button>
                  </div>
                  {overview.recentAdminActions && overview.recentAdminActions.length > 0 ? (
                    <ul className="divide-y divide-line text-xs">
                      {overview.recentAdminActions.map((act) => (
                        <li key={act.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0 font-mono">
                            <span className="text-ink truncate block">{act.action}</span>
                            <span className="text-[11px] text-ink-muted">
                              @{act.actorUsername ?? act.actor_username ?? 'system'}
                            </span>
                          </div>
                          <span className="font-mono text-ink-muted shrink-0 tabular-nums">
                            {(act.createdAt ?? act.created_at ?? '').slice(0, 10)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink-muted">No privileged actions recorded yet.</p>
                  )}
                </section>
              </div>
            </>
          ) : (
            <div className="border-b border-[var(--sketch-outline)]/25 py-10 text-center text-xs text-ink-muted font-mono">
              Loading platform snapshot…
            </div>
          )}
        </div>
      ) : null}

      <Suspense
        fallback={
          <div className="border-b border-[var(--sketch-outline)]/25 py-10 text-center text-xs text-ink-muted font-mono">
            Loading module…
          </div>
        }
      >
        {section === 'users' ? (
          <AdminUsersPanel currentUserId={user.id} isAdmin={isAdmin} onDataChanged={loadAll} />
        ) : null}

        {section === 'organizations' ? <AdminOrganizationsPanel /> : null}

        {section === 'moderation' ? (
          <AdminModerationPanel onDataChanged={loadAll} />
        ) : null}

        {section === 'ecosystem' ? (
          <AdminEcosystemPanel isAdmin={isAdmin} />
        ) : null}

        {section === 'economy' ? (
          <AdminEconomyPanel isAdmin={isAdmin} />
        ) : null}

        {section === 'notices' ? (
          <AdminNoticesPanel isAdmin={isAdmin} onDataChanged={loadAll} />
        ) : null}

        {section === 'integrations' ? (
          <AdminIntegrationsPanel
            isAdmin={isAdmin}
            integrationsHealth={integrationsHealth}
            emailStatus={emailStatus}
            onDataChanged={loadAll}
          />
        ) : null}

        {section === 'health' ? (
          <AdminHealthPanel systemHealth={systemHealth} webhooks={webhooks} />
        ) : null}

        {section === 'security' ? (
          <AdminSecurityPanel auditLogs={auditLogs} securityEvents={securityEvents} />
        ) : null}
      </Suspense>

      {section === 'analytics' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
          <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-4">
            <h2 className="font-display text-sm font-bold text-ink">Project maturity distribution</h2>
            <div className="space-y-3">
              <DistributionRow label="Level 1 · Idea" count={overview?.maturityBreakdown.idea ?? 0} total={maturityTotal} />
              <DistributionRow label="Level 2 · Active" count={overview?.maturityBreakdown.active ?? 0} total={maturityTotal} />
              <DistributionRow label="Level 3 · Established" count={overview?.maturityBreakdown.established ?? 0} total={maturityTotal} />
            </div>
          </section>

          <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-4">
            <h2 className="font-display text-sm font-bold text-ink">Contribution verification breakdown</h2>
            <div className="space-y-3">
              <DistributionRow label="Maintainer approved" count={overview?.verificationBreakdown.maintainerApproved ?? 0} total={verificationTotal} />
              <DistributionRow label="Automatically verified" count={overview?.verificationBreakdown.automaticallyVerified ?? 0} total={verificationTotal} />
              <DistributionRow label="Self-reported" count={overview?.verificationBreakdown.selfReported ?? 0} total={verificationTotal} />
            </div>
          </section>

          <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-4">
            <h2 className="font-display text-sm font-bold text-ink">Role distribution</h2>
            <div className="space-y-3">
              <DistributionRow label="Members" count={overview?.roleBreakdown?.user ?? 0} total={rolesTotal} />
              <DistributionRow label="Moderators" count={overview?.roleBreakdown?.moderator ?? 0} total={rolesTotal} />
              <DistributionRow label="Administrators" count={overview?.roleBreakdown?.admin ?? 0} total={rolesTotal} />
            </div>
          </section>

          <section className="border-b border-[var(--sketch-outline)]/25 py-4 space-y-3">
            <h2 className="font-display text-sm font-bold text-ink">Ecosystem totals</h2>
            <dl className="divide-y divide-line text-xs">
              {[
                ['Active accounts', overview?.totals.users ?? 0],
                ['Demo accounts', overview?.totals.demoUsers ?? 0],
                ['Deactivated accounts', overview?.totals.deactivatedUsers ?? 0],
                ['Opportunities listed', overview?.totals.opportunities ?? 0],
                ['Service listings', overview?.marketplace?.serviceListings ?? 0],
                ['Network spaces', overview?.network?.spaces ?? 0],
                ['Network events', overview?.network?.events ?? 0],
              ].map(([label, val]) => (
                <div key={String(label)} className="py-2 flex items-center justify-between">
                  <dt className="text-ink-secondary">{label}</dt>
                  <dd className="font-mono text-ink tabular-nums">{val}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      ) : null}
    </div>
  );
}
