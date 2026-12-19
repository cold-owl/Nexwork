import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { AUDIT_ACTION_LABELS } from '../../lib/phase5';
import {
  COMMON_TIMEZONES,
  DEFAULT_NOTIFICATION_PREFERENCES,
  formatZonedDateTime,
  type NotificationPreferences,
} from '../../lib/phase6';
import { Button } from '../ui/Button';

interface PendingInvite {
  id: string;
  projectSlug: string;
  projectName: string;
  inviterUsername: string;
  role: string;
  message: string;
  status: string;
  expiresAt: string;
}

export function PendingInvitationsCard({ onChanged }: { onChanged?: () => void }) {
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ invitations: PendingInvite[] }>('/api/invitations/mine');
      setInvites(res.invitations.filter((i) => i.status === 'pending'));
    } catch {
      setInvites([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (invites.length === 0) return null;

  const respond = async (id: string, decision: 'accepted' | 'declined') => {
    setFeedback(null);
    try {
      await apiRequest(`/api/invitations/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setFeedback(decision === 'accepted' ? 'Invitation accepted. Project added to your workspace.' : 'Invitation declined.');
      await load();
      onChanged?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not respond to invitation.');
    }
  };

  return (
    <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">Pending project invitations</h2>
        <span className="font-mono text-xs text-ink-muted tabular-nums">{invites.length}</span>
      </div>
      {feedback ? <p className="text-xs text-ink-secondary">{feedback}</p> : null}
      <ul className="divide-y divide-line">
        {invites.map((inv) => (
          <li key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <p className="font-medium text-ink">{inv.projectName}</p>
              <p className="text-ink-muted">
                Invited by @{inv.inviterUsername} as <span className="font-mono">{inv.role}</span>
                {inv.message ? ` · "${inv.message}"` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="primary" onClick={() => respond(inv.id, 'accepted')}>
                Accept
              </Button>
              <Button size="sm" variant="ghost" onClick={() => respond(inv.id, 'declined')}>
                Decline
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotificationPreferencesPanel() {
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ preferences: NotificationPreferences }>('/api/notifications/preferences')
      .then((res) => setPrefs({ ...res.preferences, securityAlerts: true }))
      .catch(() => undefined);
  }, []);

  const toggle = async (key: keyof NotificationPreferences) => {
    if (key === 'securityAlerts') return;
    const next = { ...prefs, [key]: !prefs[key], securityAlerts: true as const };
    setPrefs(next);
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiRequest<{ preferences: NotificationPreferences }>('/api/notifications/preferences', {
        method: 'PATCH',
        body: JSON.stringify(next),
      });
      setPrefs({ ...res.preferences, securityAlerts: true });
      setMsg('Preferences saved.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Preferences require migration 0007 on production Worker.');
    } finally {
      setSaving(false);
    }
  };

  const rows: Array<{ key: keyof NotificationPreferences; label: string; desc: string; locked?: boolean }> = [
    { key: 'securityAlerts', label: 'Essential security alerts', desc: 'Password changes, account recovery, and session revocations. Always enabled.', locked: true },
    { key: 'invitations', label: 'Project invitations', desc: 'Invites to join teams and accept roles.' },
    { key: 'taskAssignments', label: 'Task assignments', desc: 'When a task is assigned or reassigned to you.' },
    { key: 'discussionReplies', label: 'Discussion replies', desc: 'New replies on threads you participate in.' },
    { key: 'mentions', label: '@Mentions', desc: 'When someone mentions your @username.' },
    { key: 'contributionReviews', label: 'Contribution reviews', desc: 'Approval, rejection, or change requests on logged work.' },
    { key: 'teamUpdates', label: 'Async team updates', desc: 'Periodic collaborator check-ins on projects you belong to.' },
    { key: 'emailDigest', label: 'Email digest (requires Resend)', desc: 'Prepared for email delivery once RESEND_API_KEY is configured.' },
  ];

  return (
    <section className="rounded-lg border border-line bg-surface p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink">Notification preferences</h2>
          <p className="text-xs text-ink-muted">Live polling refreshes every 60s on active tabs (Cloudflare Workers friendly, no WebSocket overhead).</p>
        </div>
        {msg ? <span className="text-xs font-mono text-ink-secondary">{msg}</span> : null}
      </div>
      <ul className="divide-y divide-line">
        {rows.map((row) => (
          <li key={row.key} className="py-2.5 flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-ink">{row.label}</p>
              <p className="text-xs text-ink-muted">{row.desc}</p>
            </div>
            <input
              type="checkbox"
              checked={row.locked ? true : Boolean(prefs[row.key])}
              disabled={row.locked || saving}
              onChange={() => toggle(row.key)}
              className="mt-1 accent-ink"
              aria-label={row.label}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface CoordState {
  timezone: string;
  preferredHours: string;
  remoteCollaboration: boolean;
  openToMentorship: boolean;
  profileVisibility: 'public' | 'members_only';
  showContributionBreakdown: boolean;
  showContactLinks: boolean;
}

export function CoordinationAndPrivacyPanel() {
  const [state, setState] = useState<CoordState>({
    timezone: 'UTC',
    preferredHours: '',
    remoteCollaboration: true,
    openToMentorship: false,
    profileVisibility: 'public',
    showContributionBreakdown: true,
    showContactLinks: true,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ preferences: CoordState }>('/api/users/me/coordination')
      .then((res) => setState(res.preferences))
      .catch(() => undefined);
  }, []);

  const save = async () => {
    setMsg(null);
    try {
      await apiRequest('/api/users/me/coordination', {
        method: 'PATCH',
        body: JSON.stringify(state),
      });
      setMsg('Saved collaboration and privacy preferences.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not save preferences.');
    }
  };

  const handleExport = async () => {
    setExportMsg(null);
    try {
      const data = await apiRequest<Record<string, unknown>>('/api/users/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'draftwork-account-export.json';
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg('Downloaded safe JSON export (password hashes & tokens excluded).');
    } catch (err) {
      setExportMsg(err instanceof Error ? err.message : 'Export unavailable.');
    }
  };

  return (
    <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-ink">Collaboration, timezone &amp; privacy</h2>
        <p className="text-xs text-ink-muted">Voluntary preferences for async coordination. Stored timestamps remain UTC and are only formatted for display.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-ink-secondary">
          <span>Display timezone</span>
          <select
            value={state.timezone}
            onChange={(e) => setState((prev) => ({ ...prev, timezone: e.target.value }))}
            className="w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-sm text-ink"
          >
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-ink-secondary">
          <span>Preferred hours (optional)</span>
          <input
            type="text"
            value={state.preferredHours}
            onChange={(e) => setState((prev) => ({ ...prev, preferredHours: e.target.value }))}
            placeholder="e.g. 09:00–13:00"
            className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink"
          />
        </label>
      </div>
      <div className="space-y-2 text-xs text-ink-secondary">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={state.remoteCollaboration} onChange={(e) => setState((p) => ({ ...p, remoteCollaboration: e.target.checked }))} className="accent-ink" />
          Open to remote / async collaboration
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={state.openToMentorship} onChange={(e) => setState((p) => ({ ...p, openToMentorship: e.target.checked }))} className="accent-ink" />
          Open to mentoring newcomers
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={state.showContributionBreakdown} onChange={(e) => setState((p) => ({ ...p, showContributionBreakdown: e.target.checked }))} className="accent-ink" />
          Show contribution breakdown on public profile
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={state.showContactLinks} onChange={(e) => setState((p) => ({ ...p, showContactLinks: e.target.checked }))} className="accent-ink" />
          Show external profile links on public profile
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line">
        <Button type="button" size="sm" variant="primary" onClick={save}>
          Save preferences
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={handleExport}>
          Export my data (JSON)
        </Button>
        {msg ? <span className="text-xs text-ink-secondary">{msg}</span> : null}
        {exportMsg ? <span className="text-xs text-ink-secondary">{exportMsg}</span> : null}
      </div>
    </section>
  );
}

interface ReportRow {
  id: string;
  reporterUsername?: string;
  reporter_username?: string;
  reportedType?: string;
  reported_type?: string;
  reportedId?: string;
  reported_id?: string;
  reason: string;
  status: string;
  createdAt?: string;
  created_at?: string;
}

interface AuditRow {
  id: string;
  actorUsername?: string;
  actor_username?: string;
  action: string;
  targetType?: string;
  target_type?: string;
  createdAt?: string;
  created_at?: string;
}

export function ModerationDashboardPanel({ platformRole }: { platformRole: string }) {
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const isMod = platformRole === 'moderator' || platformRole === 'admin';

  const load = useCallback(async () => {
    if (!isMod) return;
    try {
      const [rRes, aRes] = await Promise.all([
        apiRequest<{ reports: ReportRow[] }>('/api/admin/reports').catch(() => ({ reports: [] })),
        apiRequest<{ logs: AuditRow[] }>('/api/admin/audit-logs').catch(() => ({ logs: [] })),
      ]);
      setReports(rRes.reports);
      setLogs(aRes.logs);
    } catch {
      // handled per-request
    }
  }, [isMod]);

  useEffect(() => {
    load();
  }, [load]);

  if (!isMod) return null;

  const updateStatus = async (id: string, status: 'open' | 'reviewing' | 'resolved' | 'dismissed') => {
    setMsg(null);
    try {
      await apiRequest(`/api/admin/reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setMsg(`Report updated to ${status}.`);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not update report.');
    }
  };

  return (
    <section className="rounded-lg border border-line bg-surface p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">Moderation &amp; audit console</h2>
          <p className="text-xs text-ink-muted">Visible strictly to moderators and administrators. Enforced server-side.</p>
        </div>
        {msg ? <span className="text-xs font-mono text-ink-secondary">{msg}</span> : null}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Abuse reports ({reports.length})</h3>
        {reports.length === 0 ? (
          <p className="text-xs text-ink-muted">No reports in queue.</p>
        ) : (
          <ul className="divide-y divide-line">
            {reports.map((r) => (
              <li key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="text-ink font-medium">{r.reportedType ?? r.reported_type}: {r.reportedId ?? r.reported_id}</p>
                  <p className="text-ink-muted">
                    {r.reason} · by @{r.reporterUsername ?? r.reporter_username ?? 'user'} · status: {r.status}
                  </p>
                </div>
                <select
                  value={r.status}
                  onChange={(e) => updateStatus(r.id, e.target.value as 'open' | 'reviewing' | 'resolved' | 'dismissed')}
                  className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-ink"
                >
                  <option value="open">open</option>
                  <option value="reviewing">reviewing</option>
                  <option value="resolved">resolved</option>
                  <option value="dismissed">dismissed</option>
                </select>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 pt-3 border-t border-line">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Recent audit events ({logs.length})</h3>
        {logs.length === 0 ? (
          <p className="text-xs text-ink-muted">No audit events logged yet.</p>
        ) : (
          <ul className="divide-y divide-line text-xs">
            {logs.slice(0, 12).map((l) => (
              <li key={l.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink-secondary">
                  <strong className="text-ink font-mono">@{l.actorUsername ?? l.actor_username ?? 'system'}</strong>{' '}
                  {AUDIT_ACTION_LABELS[l.action] ?? l.action}
                </span>
                <span className="font-mono text-ink-muted">
                  {formatZonedDateTime(l.createdAt ?? l.created_at ?? '')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
