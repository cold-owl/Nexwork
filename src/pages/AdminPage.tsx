import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Building2,
  LayoutDashboard,
  Mail,
  Megaphone,
  Menu,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { useTheme } from '../app/ThemeContext';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { AdminUsersPanel } from '../components/admin/AdminUsersPanel';
import { AdminOrganizationsPanel } from '../components/admin/AdminOrganizationsPanel';
import { AdminModerationPanel } from '../components/admin/AdminModerationPanel';
import { AdminEcosystemPanel } from '../components/admin/AdminEcosystemPanel';
import { AdminEconomyPanel } from '../components/admin/AdminEconomyPanel';
import { AdminNoticesPanel } from '../components/admin/AdminNoticesPanel';
import {
  AdminHealthPanel,
  AdminIntegrationsPanel,
  AdminSecurityPanel,
} from '../components/admin/AdminSystemPanel';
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
      { id: 'moderation', label: 'Moderation & safety', icon: ShieldAlert },
      { id: 'ecosystem', label: 'Ecosystem & rep', icon: ShieldCheck },
      { id: 'economy', label: 'Economy (DP)', icon: Activity },
      { id: 'notices', label: 'Announcements', icon: Megaphone },
    ],
  },
  {
    label: 'Platform',
    items: [
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'integrations', label: 'Integrations & email', icon: Mail },
      { id: 'health', label: 'Health & webhooks', icon: Activity },
      { id: 'security', label: 'Audit & security', icon: ShieldCheck },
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
    title: 'Unified Economy (DP)',
    subtitle: 'Monitor Draftwork Points supply, reconcile wallets, adjust pilot policies, and preview legacy conversions.',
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
      <div className="h-1.5 w-full rounded bg-surface-muted overflow-hidden">
        <div className="h-full bg-accent-solid rounded transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function AdminPage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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
      <div className="max-w-[540px] mx-auto px-5 py-24 text-center space-y-4">
        <h1 className="text-2xl font-semibold text-ink">Sign in required</h1>
        <p className="text-sm text-ink-secondary">
          The Draftwork Admin Control Center requires an authorized moderator or administrator session.
        </p>
        <LinkButton to="/login?next=/admin">Sign in</LinkButton>
      </div>
    );
  }

  if (!isPrivileged) {
    return (
      <div className="max-w-[540px] mx-auto px-5 py-24 text-center space-y-3">
        <h1 className="text-2xl font-semibold text-ink">Restricted area</h1>
        <p className="text-sm text-ink-secondary">
          Your account role (<span className="font-mono">{user.platformRole}</span>) does not have moderator or administrator access. All administrative endpoints are enforced server-side.
        </p>
        <LinkButton to="/dashboard" variant="secondary">Return to dashboard</LinkButton>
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

  const selectSection = (next: AdminSection) => {
    setSection(next);
    setMobileNavOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="px-4 h-14 border-b border-line flex items-center justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-tight text-ink truncate">Draftwork Admin</p>
          <p className="text-[11px] font-mono text-ink-muted uppercase tracking-wider">{user.platformRole}</p>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1 text-ink-muted hover:text-ink cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav aria-label="Admin sections" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-1">
            <p className="px-2.5 text-[11px] font-mono uppercase tracking-wider text-ink-muted mb-1.5">
              {group.label}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-surface-muted text-ink'
                      : 'text-ink-secondary hover:text-ink hover:bg-surface-muted/50'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 text-ink-muted" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'moderation' && openTotalReports > 0 ? (
                    <span className="font-mono text-[11px] text-accent tabular-nums">{openTotalReports}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-line space-y-2">
        <div className="px-2.5 py-1.5 text-xs">
          <p className="font-medium text-ink truncate">{user.displayName}</p>
          <p className="font-mono text-ink-muted truncate">@{user.username}</p>
        </div>
        <Link
          to="/dashboard"
          className="flex items-center gap-2 px-2.5 py-2 rounded-md text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-muted/60 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Draftwork
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-line bg-surface sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-ink/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative w-64 max-w-[82vw] h-full border-r border-line bg-surface z-10">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      {/* Main admin workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 border-b border-line bg-surface/95 backdrop-blur px-4 md:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 rounded-md border border-line text-ink-secondary hover:text-ink cursor-pointer"
              aria-label="Open admin navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <span className="hidden sm:inline">Admin</span>
                <span className="hidden sm:inline">/</span>
                <span className="font-medium text-ink truncate">{SECTION_META[section].title}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/dashboard"
              aria-label="Back to Draftwork"
              title="Back to Draftwork"
              className="lg:hidden p-2 rounded-md border border-line text-ink-secondary hover:text-ink transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </Link>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={loading}
              onClick={loadAll}
              aria-label="Refresh admin data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline ml-1.5">Refresh</span>
            </Button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2 rounded-md border border-line text-ink-secondary hover:text-ink cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </header>

        <div className="flex-1 px-4 md:px-8 py-6 md:py-8 max-w-[1220px] w-full mx-auto space-y-6">
          <div className="border-b border-line pb-4">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{SECTION_META[section].title}</h1>
            <p className="mt-1 text-sm text-ink-secondary">{SECTION_META[section].subtitle}</p>
          </div>

          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

          {section === 'overview' ? (
            <div className="space-y-6">
              {overview ? (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    {[
                      ['Active users', overview.totals.users],
                      ['Projects', overview.totals.projects],
                      ['Posts', overview.totals.communityPosts],
                      ['Network spaces', overview.network?.spaces ?? 0],
                      ['Open reports', openTotalReports],
                      ['Active notices', overview.activeNoticesCount],
                    ].map(([label, val]) => (
                      <div key={String(label)} className="rounded-lg border border-line bg-surface p-4">
                        <p className="text-xs text-ink-muted">{label}</p>
                        <p className="mt-1.5 text-2xl font-semibold font-mono text-ink tabular-nums">{val}</p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                      <h2 className="text-sm font-semibold text-ink">Action queues</h2>
                      <ul className="divide-y divide-line text-xs">
                        <li className="py-2 flex items-center justify-between">
                          <span className="text-ink-secondary">Platform reports</span>
                          <button type="button" onClick={() => selectSection('moderation')} className="font-mono text-ink hover:text-accent tabular-nums cursor-pointer">
                            {overview.totals.openReports} open
                          </button>
                        </li>
                        <li className="py-2 flex items-center justify-between">
                          <span className="text-ink-secondary">Network safety</span>
                          <button type="button" onClick={() => selectSection('moderation')} className="font-mono text-ink hover:text-accent tabular-nums cursor-pointer">
                            {overview.network?.openReports ?? 0} open
                          </button>
                        </li>
                        <li className="py-2 flex items-center justify-between">
                          <span className="text-ink-secondary">Marketplace disputes</span>
                          <button type="button" onClick={() => selectSection('moderation')} className="font-mono text-ink hover:text-accent tabular-nums cursor-pointer">
                            {overview.marketplace?.openDisputes ?? 0} open
                          </button>
                        </li>
                        <li className="py-2 flex items-center justify-between">
                          <span className="text-ink-secondary">Email delivery</span>
                          <button type="button" onClick={() => selectSection('integrations')} className="font-mono text-ink hover:text-accent cursor-pointer">
                            {emailStatus?.configured ? 'ready' : 'setup needed'}
                          </button>
                        </li>
                      </ul>
                    </section>

                    <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                      <h2 className="text-sm font-semibold text-ink">Draftwork Network</h2>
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

                    <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                      <h2 className="text-sm font-semibold text-ink">System posture</h2>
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

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                      <h2 className="text-sm font-semibold text-ink">Growth &amp; engagement</h2>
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

                    <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-ink">Recent admin actions</h2>
                        <button
                          type="button"
                          onClick={() => selectSection('security')}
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
                <div className="rounded-lg border border-line bg-surface p-8 text-center text-xs text-ink-muted">
                  Loading platform snapshot…
                </div>
              )}
            </div>
          ) : null}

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

          {section === 'analytics' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
                <h2 className="text-sm font-semibold text-ink">Project maturity distribution</h2>
                <div className="space-y-3">
                  <DistributionRow label="Level 1 · Idea" count={overview?.maturityBreakdown.idea ?? 0} total={maturityTotal} />
                  <DistributionRow label="Level 2 · Active" count={overview?.maturityBreakdown.active ?? 0} total={maturityTotal} />
                  <DistributionRow label="Level 3 · Established" count={overview?.maturityBreakdown.established ?? 0} total={maturityTotal} />
                </div>
              </section>

              <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
                <h2 className="text-sm font-semibold text-ink">Contribution verification breakdown</h2>
                <div className="space-y-3">
                  <DistributionRow label="Maintainer approved" count={overview?.verificationBreakdown.maintainerApproved ?? 0} total={verificationTotal} />
                  <DistributionRow label="Automatically verified" count={overview?.verificationBreakdown.automaticallyVerified ?? 0} total={verificationTotal} />
                  <DistributionRow label="Self-reported" count={overview?.verificationBreakdown.selfReported ?? 0} total={verificationTotal} />
                </div>
              </section>

              <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
                <h2 className="text-sm font-semibold text-ink">Role distribution</h2>
                <div className="space-y-3">
                  <DistributionRow label="Members" count={overview?.roleBreakdown?.user ?? 0} total={rolesTotal} />
                  <DistributionRow label="Moderators" count={overview?.roleBreakdown?.moderator ?? 0} total={rolesTotal} />
                  <DistributionRow label="Administrators" count={overview?.roleBreakdown?.admin ?? 0} total={rolesTotal} />
                </div>
              </section>

              <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Ecosystem totals</h2>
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
      </div>
    </div>
  );
}
