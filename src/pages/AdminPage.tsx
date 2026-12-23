import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { SECURITY_HEADER_ASSESSMENT, type PlatformAnalyticsSummary } from '../lib/v3AdminPlatform';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { ModerationDashboardPanel } from '../components/settings/Phase26AppPanels';

interface WebhookHistoryItem {
  id: string;
  deliveryId: string;
  event: string;
  repoFullName: string;
  status: string;
  detail: string;
  receivedAt: string;
}

export default function AdminPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<PlatformAnalyticsSummary | null>(null);
  const [health, setHealth] = useState<Record<string, string> | null>(null);
  const [usersList, setUsersList] = useState<Array<{ id: string; username: string; displayName?: string; display_name?: string; platformRole?: string; platform_role?: string }>>([]);
  const [webhooks, setWebhooks] = useState<WebhookHistoryItem[]>([]);
  const [networkReports, setNetworkReports] = useState<Array<{ id: string; targetType: string; targetId: string; reason: string; details: string; status: string; createdAt: string }>>([]);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeBody, setNoticeBody] = useState('');
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [gmailLaunching, setGmailLaunching] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isPrivileged = user && (user.platformRole === 'admin' || user.platformRole === 'moderator');
  const isAdmin = user?.platformRole === 'admin';

  useEffect(() => {
    updatePageSeo({
      title: 'Administration & Analytics',
      description: 'Internal moderation, aggregate analytics, integration readiness, and security governance console.',
      robots: 'noindex,nofollow',
    });
  }, []);

  const load = useCallback(async () => {
    if (!isPrivileged) return;
    setError(null);
    try {
      const [ov, hl, us, wh, nr] = await Promise.all([
        apiRequest<PlatformAnalyticsSummary>('/api/admin/overview'),
        apiRequest<Record<string, string>>('/api/integrations/health').catch(() => null),
        apiRequest<{ users: Array<{ id: string; username: string; displayName?: string; display_name?: string; platformRole?: string; platform_role?: string }> }>('/api/admin/users').catch(() => ({ users: [] })),
        apiRequest<{ deliveries: WebhookHistoryItem[] }>('/api/admin/webhooks/history').catch(() => ({ deliveries: [] })),
        apiRequest<{ reports: Array<{ id: string; targetType: string; targetId: string; reason: string; details: string; status: string; createdAt: string }> }>('/api/network/admin/reports').catch(() => ({ reports: [] })),
      ]);
      setOverview(ov);
      if (hl) setHealth(hl);
      setUsersList(us.users);
      setWebhooks(wh.deliveries ?? []);
      setNetworkReports(nr.reports ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    }
  }, [isPrivileged]);

  useEffect(() => {
    load();
  }, [load]);

  if (!user) {
    return (
      <div className="max-w-[640px] mx-auto px-5 py-20 text-center space-y-4">
        <h1 className="text-2xl font-semibold text-ink">Sign in required</h1>
        <p className="text-sm text-ink-secondary">Administration and governance controls require an authorized moderator or administrator session.</p>
        <LinkButton to="/login?next=/admin">Sign in</LinkButton>
      </div>
    );
  }

  if (!isPrivileged) {
    return (
      <div className="max-w-[640px] mx-auto px-5 py-20 text-center space-y-3">
        <h1 className="text-2xl font-semibold text-ink">Restricted area</h1>
        <p className="text-sm text-ink-secondary">
          Your account role (<span className="font-mono">{user.platformRole}</span>) does not have moderator or administrator access. All admin endpoints are enforced server-side.
        </p>
        <LinkButton to="/dashboard" variant="secondary">Return to dashboard</LinkButton>
      </div>
    );
  }

  const handlePublishNotice = async (e: FormEvent) => {
    e.preventDefault();
    setNoticeMsg(null);
    try {
      await apiRequest('/api/admin/notices', {
        method: 'POST',
        body: JSON.stringify({ title: noticeTitle, body: noticeBody, severity: 'info' }),
      });
      setNoticeTitle('');
      setNoticeBody('');
      setNoticeMsg('Platform notice published.');
      await load();
    } catch (err) {
      setNoticeMsg(err instanceof Error ? err.message : 'Could not publish notice.');
    }
  };

  const handleAuthorizeGmail = async () => {
    setGmailError(null);
    setGmailLaunching(true);
    try {
      const res = await apiRequest<{ launchUrl?: string }>('/api/email/gmail/oauth/start');
      if (!res?.launchUrl) {
        throw new Error('The server did not return a Gmail launch URL.');
      }
      const parsed = new URL(res.launchUrl);
      if (
        parsed.protocol !== 'https:' ||
        parsed.origin !== 'https://draftwork-api.saikiadhrishit.workers.dev' ||
        parsed.pathname !== '/api/email/gmail/oauth/launch' ||
        !parsed.searchParams.get('ticket')
      ) {
        throw new Error('Received an unexpected Gmail authorization URL.');
      }
      window.location.assign(parsed.toString());
    } catch (err) {
      setGmailError(err instanceof Error ? err.message : 'Unable to start Gmail authorization.');
      setGmailLaunching(false);
    }
  };

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-8">
      <div className="pb-6 border-b border-line">
        <h1 className="text-3xl font-semibold tracking-tight text-ink" id="admin-overview">Administration &amp; Governance</h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          Aggregate, privacy-conscious metrics, moderation queues, integration readiness, and security posture.
        </p>
      </div>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

      {overview ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            ['Users', overview.totals.users],
            ['Projects', overview.totals.projects],
            ['Posts', overview.totals.communityPosts],
            ['Orgs', overview.totals.organizations],
            ['Opportunities', overview.totals.opportunities],
            ['Open reports', overview.totals.openReports],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border border-line bg-surface p-3.5">
              <p className="text-xs text-ink-muted">{label}</p>
              <p className="mt-1 text-2xl font-semibold font-mono text-ink tabular-nums">{value}</p>
            </div>
          ))}
        </div>
      ) : null}

      {overview ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
            <h2 className="text-sm font-semibold text-ink" id="admin-projects">Project maturity distribution</h2>
            <ul className="space-y-1 text-xs font-mono text-ink-secondary tabular-nums">
              <li>Level 1 · Idea: <strong className="text-ink">{overview.maturityBreakdown.idea}</strong></li>
              <li>Level 2 · Active: <strong className="text-ink">{overview.maturityBreakdown.active}</strong></li>
              <li>Level 3 · Established: <strong className="text-ink">{overview.maturityBreakdown.established}</strong></li>
            </ul>
          </section>
          <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
            <h2 className="text-sm font-semibold text-ink">Contribution verification stats</h2>
            <ul className="space-y-1 text-xs font-mono text-ink-secondary tabular-nums">
              <li>Maintainer approved: <strong className="text-ink">{overview.verificationBreakdown.maintainerApproved}</strong></li>
              <li>Auto-verified (provider): <strong className="text-ink">{overview.verificationBreakdown.automaticallyVerified}</strong></li>
              <li>Self-reported: <strong className="text-ink">{overview.verificationBreakdown.selfReported}</strong></li>
            </ul>
          </section>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink" id="admin-integrations">Integration health matrix</h2>
          {health ? (
            <ul className="divide-y divide-line text-xs">
              {Object.entries(health).map(([key, state]) => (
                <li key={key} className="py-1.5 flex items-center justify-between font-mono">
                  <span className="text-ink-secondary">{key}</span>
                  <span className={state === 'configured' ? 'text-ink font-semibold' : 'text-ink-muted'}>{state}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-muted">Health check unavailable.</p>
          )}
          {isAdmin ? (
            <div className="pt-3 border-t border-line space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-ink">Gmail sender authorization</p>
                  <p className="text-xs text-ink-muted">
                    One-time admin consent for <span className="font-mono">gmail.send</span> via single-use launch link.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={gmailLaunching}
                  onClick={handleAuthorizeGmail}
                >
                  {gmailLaunching ? 'Starting…' : 'Authorize Gmail sender'}
                </Button>
              </div>
              {gmailError ? (
                <p role="alert" className="text-xs text-danger">
                  {gmailError}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink" id="admin-notices">Publish platform notice</h2>
          <form onSubmit={handlePublishNotice} className="space-y-2.5">
            <input type="text" required value={noticeTitle} onChange={(e) => setNoticeTitle(e.target.value)} placeholder="Notice title" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
            <textarea rows={2} required value={noticeBody} onChange={(e) => setNoticeBody(e.target.value)} placeholder="Maintenance or governance message…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
            <Button type="submit" size="sm" variant="primary">Publish notice</Button>
          </form>
          {noticeMsg ? <p className="text-xs font-mono text-ink-secondary">{noticeMsg}</p> : null}
        </section>
      </div>

      <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
        <h2 className="text-sm font-semibold text-ink" id="admin-security">Security headers &amp; CSP assessment</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-ink-muted font-mono">
                <th className="py-2 pr-3">Header</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Assessment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {SECURITY_HEADER_ASSESSMENT.map((row) => (
                <tr key={row.header}>
                  <td className="py-2 pr-3 font-mono text-ink whitespace-nowrap">{row.header}</td>
                  <td className="py-2 pr-3 font-mono text-ink-muted whitespace-nowrap">{row.status}</td>
                  <td className="py-2 text-ink-secondary">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
        <h2 className="text-sm font-semibold text-ink" id="admin-moderation">Moderation queue &amp; audit trail</h2>
        <ModerationDashboardPanel platformRole={user.platformRole} />
      </section>

      <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
        <h2 className="text-sm font-semibold text-ink" id="admin-network">Draftwork Network safety reports ({networkReports.length})</h2>
        {networkReports.length === 0 ? (
          <p className="text-xs text-ink-muted">No network safety reports submitted in this environment.</p>
        ) : (
          <ul className="divide-y divide-line text-xs">
            {networkReports.map((r) => (
              <li key={r.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-ink-muted">{r.targetType}</span> · <strong className="text-ink">{r.reason}</strong>
                  {r.details ? <p className="text-ink-secondary mt-0.5">{r.details}</p> : null}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-ink-muted">{r.status}</span>
                  {r.status === 'open' ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          await apiRequest(`/api/network/admin/reports/${r.id}/resolve`, { method: 'POST', body: JSON.stringify({ status: 'resolved', note: 'Reviewed by moderator.' }) });
                          load();
                        }}
                      >
                        Resolve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await apiRequest(`/api/network/admin/reports/${r.id}/resolve`, { method: 'POST', body: JSON.stringify({ status: 'dismissed', note: 'No violation found.' }) });
                          load();
                        }}
                      >
                        Dismiss
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
        <h2 className="text-sm font-semibold text-ink" id="admin-webhooks">Recent webhook deliveries ({webhooks.length})</h2>
        {webhooks.length === 0 ? (
          <p className="text-xs text-ink-muted">No GitHub webhook deliveries have been recorded in this environment yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-muted font-mono">
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Repository</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {webhooks.slice(0, 15).map((wh) => (
                  <tr key={wh.id}>
                    <td className="py-2 pr-3 font-mono text-ink whitespace-nowrap">{wh.event}</td>
                    <td className="py-2 pr-3 font-mono text-ink-secondary whitespace-nowrap">{wh.repoFullName || '—'}</td>
                    <td className="py-2 pr-3 font-mono text-ink-muted whitespace-nowrap">{wh.status}</td>
                    <td className="py-2 text-ink-secondary">{wh.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-line bg-surface p-4 space-y-2">
        <h2 className="text-sm font-semibold text-ink" id="admin-accounts">Active accounts snapshot ({usersList.length})</h2>
        <ul className="divide-y divide-line text-xs">
          {usersList.slice(0, 12).map((u) => (
            <li key={u.id} className="py-1.5 flex items-center justify-between">
              <span className="text-ink">{u.displayName ?? u.display_name} <span className="font-mono text-ink-muted">@{u.username}</span></span>
              <span className="font-mono text-ink-muted">{u.platformRole ?? u.platform_role}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
