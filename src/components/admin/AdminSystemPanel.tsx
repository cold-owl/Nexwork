import { useState } from 'react';
import { Button } from '../ui/Button';
import { SECURITY_HEADER_ASSESSMENT } from '../../lib/v3AdminPlatform';
import { apiRequest } from '../../services/api';
import type {
  AuditLogRow,
  EmailStatusData,
  SecurityEventsData,
  SystemHealthData,
  WebhookDeliveryRow,
} from './types';

interface AdminIntegrationsPanelProps {
  isAdmin: boolean;
  integrationsHealth: Record<string, string> | null;
  emailStatus: EmailStatusData | null;
  onDataChanged?: () => void;
}

export function AdminIntegrationsPanel({
  isAdmin,
  integrationsHealth,
  emailStatus,
  onDataChanged,
}: AdminIntegrationsPanelProps) {
  const [gmailLaunching, setGmailLaunching] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [testRecipient, setTestRecipient] = useState('');
  const [testSending, setTestSending] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<string | null>(null);

  // Preserved Option A Gmail OAuth launch workflow (strict origin & path validation)
  const handleAuthorizeGmail = async () => {
    setGmailError(null);
    setGmailLaunching(true);
    try {
      const res = await apiRequest<{ launchUrl?: string }>('/api/email/gmail/oauth/start');
      if (!res?.launchUrl) {
        throw new Error('The server did not return a Gmail launch URL.');
      }
      const parsed = new URL(res.launchUrl);
      let expectedOrigin: string | null = null;
      if (emailStatus?.callbackUri) {
        try {
          expectedOrigin = new URL(emailStatus.callbackUri).origin;
        } catch {
          expectedOrigin = null;
        }
      }
      if (!expectedOrigin && typeof window !== 'undefined') {
        expectedOrigin = window.location.origin;
      }
      if (
        parsed.protocol !== 'https:' ||
        !expectedOrigin ||
        parsed.origin !== expectedOrigin ||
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

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestError(null);
    setTestFeedback(null);
    setTestSending(true);
    try {
      const payload = testRecipient.trim() ? { to: testRecipient.trim() } : {};
      const res = await apiRequest<{ ok: boolean; message?: string; provider?: string }>('/api/admin/email/test', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setTestFeedback(res.message ?? `Test email sent via ${res.provider ?? 'configured provider'}.`);
      onDataChanged?.();
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Unable to send test email.');
      onDataChanged?.();
    } finally {
      setTestSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <section className="border-b border-line py-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-ink">Transactional email delivery</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Live non-secret configuration status. Refresh tokens and client secrets are never exposed.
          </p>
        </div>

        {emailStatus ? (
          <dl className="divide-y divide-line text-xs">
            {[
              ['Provider', emailStatus.provider],
              ['Delivery ready', emailStatus.configured ? 'yes' : 'no'],
              ['From address', emailStatus.fromAddress ?? 'not set'],
              ['From name', emailStatus.fromName ?? 'not set'],
              ['Gmail OAuth client', emailStatus.oauthClientConfigured ? 'configured' : 'missing'],
              ['Gmail refresh token', emailStatus.refreshTokenConfigured ? 'configured' : 'pending consent'],
              ['Resend fallback', emailStatus.resendConfigured ? 'configured' : 'unconfigured'],
              ['OAuth scope', emailStatus.requestedScope],
              ['Callback URI', emailStatus.callbackUri],
              ['Public app URL', emailStatus.appPublicUrl ?? 'not set'],
              [
                'Last test email',
                emailStatus.lastTestEmail
                  ? `${emailStatus.lastTestEmail.status} · ${emailStatus.lastTestEmail.provider ?? 'unknown'} · ${emailStatus.lastTestEmail.recipientDomain ?? ''} (${(emailStatus.lastTestEmail.createdAt ?? '').slice(0, 19).replace('T', ' ')} UTC)`
                  : 'none recorded',
              ],
            ].map(([label, val]) => (
              <div key={label} className="py-2 flex items-center justify-between gap-4">
                <dt className="text-ink-muted shrink-0">{label}</dt>
                <dd className="font-mono text-ink text-right break-all">{val}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-xs text-ink-muted">Email status unavailable in this runtime.</p>
        )}

        {emailStatus?.message ? (
          <p className="text-xs text-ink-secondary bg-surface-muted/60 rounded-md p-3">
            {emailStatus.message}
          </p>
        ) : null}

        {emailStatus?.testingModeNote ? (
          <p className="text-[11px] text-ink-muted border-t border-line pt-3">
            {emailStatus.testingModeNote}
          </p>
        ) : null}

        {isAdmin ? (
          <>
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

            <form onSubmit={handleSendTestEmail} className="pt-3 border-t border-line space-y-2.5">
              <div>
                <p className="text-xs font-medium text-ink">Send test email</p>
                <p className="text-xs text-ink-muted">
                  Rate-limited to 3 per hour. Leave blank to send to your signed-in admin email.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  value={testRecipient}
                  onChange={(e) => setTestRecipient(e.target.value)}
                  placeholder="Recipient email (optional)"
                  aria-label="Test email recipient"
                  className="flex-1 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={testSending || !emailStatus?.configured}
                >
                  {testSending ? 'Sending…' : 'Send test email'}
                </Button>
              </div>
              {!emailStatus?.configured ? (
                <p className="text-[11px] text-ink-muted">
                  Disabled until Gmail OAuth (<span className="font-mono">GMAIL_REFRESH_TOKEN</span>) or Resend is configured.
                </p>
              ) : null}
              {testError ? (
                <p role="alert" className="text-xs text-danger">
                  {testError}
                </p>
              ) : null}
              {testFeedback ? (
                <p role="status" className="text-xs font-mono text-ink-secondary">
                  {testFeedback}
                </p>
              ) : null}
            </form>
          </>
        ) : null}
      </section>

      <section className="border-b border-line py-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-ink">Provider integrations matrix</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Runtime readiness for OAuth, webhooks, storage, captcha, and email providers.
          </p>
        </div>
        {integrationsHealth ? (
          <ul className="divide-y divide-line text-xs">
            {Object.entries(integrationsHealth).map(([key, state]) => (
              <li key={key} className="py-2 flex items-center justify-between font-mono">
                <span className="text-ink-secondary">{key}</span>
                <span className={state === 'configured' || state === 'gmail' || state === 'resend' ? 'text-ink font-semibold' : 'text-ink-muted'}>
                  {state}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-ink-muted">Integration health matrix unavailable.</p>
        )}
      </section>
    </div>
  );
}

interface AdminHealthPanelProps {
  systemHealth: SystemHealthData | null;
  webhooks: WebhookDeliveryRow[];
}

export function AdminHealthPanel({ systemHealth, webhooks }: AdminHealthPanelProps) {
  return (
    <div className="space-y-5">
      {systemHealth ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['API status', systemHealth.status ?? 'unknown'],
            ['DB latency', systemHealth.database ? `${systemHealth.database.latencyMs} ms` : '—'],
            ['Migrations applied', String(systemHealth.database?.appliedMigrations ?? 0)],
            ['Active sessions', String(systemHealth.activeSessions ?? 0)],
          ].map(([label, val]) => (
            <div key={label} className="border-b border-line py-4">
              <p className="text-xs text-ink-muted">{label}</p>
              <p className="mt-1 text-xl font-semibold font-mono text-ink tabular-nums">{val}</p>
            </div>
          ))}
        </div>
      ) : null}

      {systemHealth ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="border-b border-line py-4 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Runtime &amp; database details</h2>
            <dl className="divide-y divide-line text-xs">
              {[
                ['Runtime', systemHealth.runtime ?? 'unknown'],
                ['Environment', systemHealth.environment ?? 'unknown'],
                ['Session transport', systemHealth.sessionTransport ?? 'unknown'],
                ['Database connected', systemHealth.database?.connected ? 'yes' : 'no'],
                ['Latest migration', systemHealth.database?.latestMigration ?? '—'],
                ['Schema tables', String(systemHealth.database?.tableCount ?? 0)],
                ['Checked at', systemHealth.checkedAt ? `${systemHealth.checkedAt.replace('T', ' ').slice(0, 19)} UTC` : '—'],
              ].map(([label, val]) => (
                <div key={label} className="py-2 flex items-center justify-between gap-4">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd className="font-mono text-ink text-right">{val}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="border-b border-line py-4 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Runtime bindings &amp; keys</h2>
            <ul className="divide-y divide-line text-xs">
              {Object.entries(systemHealth.bindings ?? {}).map(([name, ok]) => (
                <li key={name} className="py-2 flex items-center justify-between font-mono">
                  <span className="text-ink-secondary">{name}</span>
                  <span className={ok ? 'text-ink font-semibold' : 'text-ink-muted'}>
                    {ok ? 'present' : 'not configured'}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <div className="border-b border-line p-8 text-center text-xs text-ink-muted">
          System health snapshot unavailable.
        </div>
      )}

      <section className="border-b border-line py-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Webhook delivery monitor</h2>
          <span className="text-xs font-mono text-ink-muted tabular-nums">{webhooks.length} recent</span>
        </div>
        {webhooks.length === 0 ? (
          <p className="text-xs text-ink-muted">No GitHub webhook deliveries have been recorded in this environment yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-muted font-mono">
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Delivery ID</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {webhooks.slice(0, 25).map((wh) => (
                  <tr key={wh.id}>
                    <td className="py-2 pr-3 font-mono text-ink whitespace-nowrap">{wh.eventType ?? wh.event ?? '—'}</td>
                    <td className="py-2 pr-3 font-mono text-ink-secondary whitespace-nowrap">{wh.deliveryId}</td>
                    <td className="py-2 pr-3 font-mono text-ink-muted whitespace-nowrap">{wh.status}</td>
                    <td className="py-2 font-mono text-ink-muted whitespace-nowrap tabular-nums">{(wh.receivedAt ?? '').slice(0, 19).replace('T', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

interface AdminSecurityPanelProps {
  auditLogs: AuditLogRow[];
  securityEvents: SecurityEventsData | null;
}

export function AdminSecurityPanel({ auditLogs, securityEvents }: AdminSecurityPanelProps) {
  const combinedLogs = auditLogs.length > 0 ? auditLogs : securityEvents?.events ?? [];

  return (
    <div className="space-y-5">
      {securityEvents?.summary ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            ['Active restrictions', securityEvents.summary.activeRestrictions ?? 0],
            ['Active sessions', securityEvents.summary.activeSessions ?? 0],
            ['Gmail launch tickets', securityEvents.summary.gmailLaunchTicketsIssued ?? 0],
          ].map(([label, val]) => (
            <div key={String(label)} className="border-b border-line py-4">
              <p className="text-xs text-ink-muted">{label}</p>
              <p className="mt-1 text-2xl font-semibold font-mono text-ink tabular-nums">{val}</p>
            </div>
          ))}
        </div>
      ) : null}

      <section className="border-b border-line py-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Audit &amp; security log</h2>
          <span className="text-xs font-mono text-ink-muted tabular-nums">{combinedLogs.length} entries</span>
        </div>
        {combinedLogs.length === 0 ? (
          <p className="text-xs text-ink-muted">No audit events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-muted font-mono">
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Target</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {combinedLogs.slice(0, 40).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 font-mono text-ink whitespace-nowrap">{log.action}</td>
                    <td className="py-2 pr-3 font-mono text-ink-secondary whitespace-nowrap">
                      {log.actor_username ?? log.actorUsername ?? 'system'}
                    </td>
                    <td className="py-2 pr-3 font-mono text-ink-muted whitespace-nowrap">
                      {(log.target_type ?? log.targetType ?? '')} {(log.target_id ?? log.targetId ?? '')}
                    </td>
                    <td className="py-2 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                      {(log.created_at ?? log.createdAt ?? '').slice(0, 19).replace('T', ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="border-b border-line py-4 space-y-3">
        <h2 className="text-sm font-semibold text-ink">Security headers &amp; CSP assessment</h2>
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
    </div>
  );
}
