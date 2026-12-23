import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Github, KeyRound, LogOut, Mail, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest, setAuthToken } from '../services/api';
import { Button, LinkButton } from '../components/ui/Button';
import {
  CoordinationAndPrivacyPanel,
  ModerationDashboardPanel,
} from '../components/settings/Phase26AppPanels';
import { ApiKeysAndAutomationPanel } from '../components/settings/ApiKeysAndAutomationPanel';
import type { IntegrationStatus } from '../types/domain';

export default function SettingsPage() {
  const { user, authLoading, logout } = useAuth();
  const navigate = useNavigate();

  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [githubStatus, setGithubStatus] = useState<{ configured: boolean; linked: boolean; githubUsername: string | null; githubUrl: string | null; message: string } | null>(null);\n  const [githubBusy, setGithubBusy] = useState(false);\n  const [githubActionMessage, setGithubActionMessage] = useState<string | null>(null);\n  const [githubActionError, setGithubActionError] = useState<string | null>(null);

  // Password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  // Session actions
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Deactivate account
  const [showDeactivate, setShowDeactivate] = useState(false);
  const [deactivatePassword, setDeactivatePassword] = useState('');
  const [deactivateText, setDeactivateText] = useState('');
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<IntegrationStatus>('/api/config/integrations')
      .then(setIntegrations).catch(() => undefined);
    if (user) {
      apiRequest<{ configured: boolean; linked: boolean; githubUsername: string | null; githubUrl: string | null; message: string }>('/api/github/status')
        .then(setGithubStatus).catch(() => undefined);
    } else {
      setGithubStatus(null);
    }
  }, [user]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('github');
    if (!result) return;
    const messages: Record<string, string> = {
      connected: 'GitHub account connected successfully.',
      cancelled: 'GitHub connection was cancelled.',
      already_linked: 'That GitHub account is already connected to another Draftwork account, or this account already has a GitHub identity.',
      unconfigured: 'GitHub OAuth is not configured on the server.',
      exchange_failed: 'GitHub authorization could not be exchanged. Please try again.',
      profile_failed: 'Draftwork could not verify your GitHub profile.',
      link_failed: 'GitHub was verified, but Draftwork could not save the connection. Please try again.',
    };
    if (result === 'connected') setGithubActionMessage(messages[result]);
    else setGithubActionError(messages[result] ?? 'GitHub connection failed.');
    params.delete('github');
    const query = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
    apiRequest<{ configured: boolean; linked: boolean; githubUsername: string | null; githubUrl: string | null; message: string }>('/api/github/status')
      .then(setGithubStatus).catch(() => undefined);
  }, []);

  const handleGithubConnect = async () => {
    setGithubBusy(true);
    setGithubActionError(null);
    setGithubActionMessage(null);
    try {
      const result = await apiRequest<{ authorizationUrl: string }>('/api/github/link', { method: 'POST' });
      window.location.assign(result.authorizationUrl);
    } catch (err) {
      setGithubActionError(err instanceof Error ? err.message : 'Unable to start GitHub connection.');
      setGithubBusy(false);
    }
  };

  const handleGithubDisconnect = async () => {
    setGithubBusy(true);
    setGithubActionError(null);
    setGithubActionMessage(null);
    try {
      await apiRequest('/api/github/link', { method: 'DELETE' });
      setGithubActionMessage('GitHub account disconnected.');
      const status = await apiRequest<{ configured: boolean; linked: boolean; githubUsername: string | null; githubUrl: string | null; message: string }>('/api/github/status');
      setGithubStatus(status);
    } catch (err) {
      setGithubActionError(err instanceof Error ? err.message : 'Unable to disconnect GitHub.');
    } finally {
      setGithubBusy(false);
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-[820px] mx-auto px-5 md:px-8 py-12">
        <div className="h-7 w-48 rounded-md bg-surface-hover animate-pulse" />
        <div className="mt-6 h-44 w-full rounded-lg bg-surface-hover animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-[540px] mx-auto px-5 py-20 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Sign in to manage settings</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Account security, password management, and connected services are available when signed in.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <LinkButton to="/login?next=/settings">Sign in</LinkButton>
          <LinkButton to="/register?next=/settings" variant="secondary">
            Create account
          </LinkButton>
        </div>
      </div>
    );
  }

  const handlePasswordChange = async (event: FormEvent) => {
    event.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwSuccess('Password updated. Other active sessions were signed out.');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleLogoutAll = async () => {
    setSessionBusy(true);
    setSessionError(null);
    setSessionMessage(null);
    try {
      await apiRequest('/api/auth/logout-all', { method: 'POST' });
      setAuthToken(null);
      await logout();
      setSessionMessage('All sessions were revoked.');
      navigate('/login');
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Unable to sign out other sessions.');
    } finally {
      setSessionBusy(false);
    }
  };

  const handleDeactivate = async (event: FormEvent) => {
    event.preventDefault();
    setDeactivateError(null);
    if (deactivateText !== 'DEACTIVATE') {
      setDeactivateError('Type DEACTIVATE in uppercase to confirm.');
      return;
    }
    setDeactivateBusy(true);
    try {
      await apiRequest('/api/auth/deactivate', {
        method: 'POST',
        body: JSON.stringify({ password: deactivatePassword, confirmation: 'DEACTIVATE' }),
      });
      setAuthToken(null);
      await logout();
      navigate('/');
    } catch (err) {
      setDeactivateError(err instanceof Error ? err.message : 'Unable to deactivate account.');
    } finally {
      setDeactivateBusy(false);
    }
  };

  return (
    <div className="max-w-[820px] mx-auto px-5 md:px-8 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Settings</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage account security, active sessions, and integration readiness.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/ecosystem" className="text-xs font-medium text-accent hover:text-accent-hover transition-colors whitespace-nowrap">
            Experience profile &amp; modules
          </Link>
          <LinkButton to={`/u/${user.username}`} variant="secondary" size="sm">
            <User className="w-3.5 h-3.5" />
            Edit public profile
          </LinkButton>
        </div>
      </div>

      <div className="mt-8 space-y-8">
        {/* Account summary */}
        <section className="rounded-lg border border-line bg-surface p-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-base font-semibold text-ink">Account overview</h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Signed in as <span className="font-medium text-ink">{user.displayName}</span>{' '}
                <span className="font-mono text-xs text-ink-muted">@{user.username}</span>
              </p>
            </div>
            <Link
              to={`/u/${user.username}`}
              className="text-xs font-medium text-accent hover:underline"
            >
              View profile
            </Link>
          </div>
          <div className="mt-4 pt-4 border-t border-line-subtle grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div className="flex items-start gap-2.5">
              <Mail className="w-4 h-4 mt-0.5 text-ink-muted shrink-0" />
              <div>
                <p className="font-medium text-ink">Email verification</p>
                <p className="text-xs text-ink-secondary mt-0.5">
                  {user.emailVerified
                    ? 'Email address verified.'
                    : integrations?.emailDeliveryConfigured
                      ? 'Not yet verified. Request a verification link from your account flow.'
                      : 'Pending — transactional email delivery is not configured on this environment yet.'}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 mt-0.5 text-ink-muted shrink-0" />
              <div>
                <p className="font-medium text-ink">Role & availability</p>
                <p className="text-xs text-ink-secondary mt-0.5 capitalize">
                  {user.platformRole} account · {user.availability} for collaboration
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Change password */}
        <section className="rounded-lg border border-line bg-surface p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-ink-muted" />
            <h2 className="text-base font-semibold text-ink">Change password</h2>
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Updating your password immediately signs out all other active sessions.
          </p>

          <form onSubmit={handlePasswordChange} className="mt-5 space-y-4 max-w-[440px]">
            <div>
              <label htmlFor="current-password" className="block text-xs font-medium text-ink-secondary mb-1.5">
                Current password
              </label>
              <input
                id="current-password"
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-line bg-canvas text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div>
              <label htmlFor="new-password" className="block text-xs font-medium text-ink-secondary mb-1.5">
                New password (8+ characters)
              </label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-line bg-canvas text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div>
              <label htmlFor="confirm-password" className="block text-xs font-medium text-ink-secondary mb-1.5">
                Confirm new password
              </label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-line bg-canvas text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            {pwError ? (
              <p role="alert" className="text-xs text-danger">
                {pwError}
              </p>
            ) : null}
            {pwSuccess ? (
              <p role="status" className="text-xs text-success flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {pwSuccess}
              </p>
            ) : null}

            <Button type="submit" disabled={pwSaving}>
              {pwSaving ? 'Updating...' : 'Update password'}
            </Button>
          </form>
        </section>

        {/* Connected integrations */}
        <section className="rounded-lg border border-line bg-surface p-6">
          <div className="flex items-center gap-2">
            <Github className="w-4 h-4 text-ink-muted" />
            <h2 className="text-base font-semibold text-ink">GitHub & external services</h2>
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Connect your GitHub identity to your existing Draftwork account. This does not merge accounts or grant repository access.
          </p>
          <div className="mt-4 divide-y divide-line-subtle text-sm">
            <div className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-ink">GitHub OAuth</p>
                <p className="text-xs text-ink-secondary mt-0.5">
                  {githubStatus?.linked && githubStatus.githubUsername
                    ? `Connected as @${githubStatus.githubUsername}`
                    : githubStatus?.message ?? 'Checking configuration...'}
                </p>
                {githubStatus?.linked && githubStatus.githubUrl && (
                  <a href={githubStatus.githubUrl} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">
                    View GitHub profile
                  </a>
                )}
              </div>
              {githubStatus?.linked ? (
                <Button type="button" variant="secondary" disabled={githubBusy} onClick={handleGithubDisconnect}>
                  {githubBusy ? 'Please wait...' : 'Disconnect'}
                </Button>
              ) : (
                <Button type="button" disabled={!githubStatus?.configured || githubBusy} onClick={handleGithubConnect}>
                  {githubBusy ? 'Connecting...' : 'Connect GitHub'}
                </Button>
              )}
            </div>
            {githubActionMessage && <p className="py-2 text-xs text-emerald-600">{githubActionMessage}</p>}
            {githubActionError && <p className="py-2 text-xs text-red-600">{githubActionError}</p>}
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-ink">Transactional email</p>
                <p className="text-xs text-ink-secondary mt-0.5">
                  {integrations?.emailDeliveryConfigured
                    ? 'Email provider credentials detected.'
                    : 'Password resets and email verification are deferred until RESEND_API_KEY is configured.'}
                </p>
              </div>
              <span className="font-mono text-xs text-ink-muted">
                {integrations?.emailDeliveryConfigured ? 'Configured' : 'Deferred'}
              </span>
            </div>
          </div>
        </section>

        {/* Sessions */}
        <section className="rounded-lg border border-line bg-surface p-6">
          <div className="flex items-center gap-2">
            <LogOut className="w-4 h-4 text-ink-muted" />
            <h2 className="text-base font-semibold text-ink">Active sessions</h2>
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Sign out across every browser and device currently holding an active session for your account.
          </p>
          {sessionError ? (
            <p role="alert" className="mt-3 text-xs text-danger">
              {sessionError}
            </p>
          ) : null}
          {sessionMessage ? (
            <p role="status" className="mt-3 text-xs text-success">
              {sessionMessage}
            </p>
          ) : null}
          <div className="mt-4">
            <Button variant="secondary" onClick={handleLogoutAll} disabled={sessionBusy}>
              {sessionBusy ? 'Signing out...' : 'Sign out all devices'}
            </Button>
          </div>
        </section>

        {/* Deactivate account */}
        <section className="rounded-lg border border-danger/30 bg-surface p-6">
          <div className="flex items-center gap-2 text-danger">
            <AlertTriangle className="w-4 h-4" />
            <h2 className="text-base font-semibold">Deactivate account</h2>
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Deactivating signs you out immediately, hides your public profile, and blocks future sign-ins while preserving project history integrity.
          </p>

          {!showDeactivate ? (
            <div className="mt-4">
              <Button variant="danger" size="sm" onClick={() => setShowDeactivate(true)}>
                Deactivate account...
              </Button>
            </div>
          ) : (
            <form onSubmit={handleDeactivate} className="mt-5 space-y-4 max-w-[440px] pt-4 border-t border-line-subtle">
              <div>
                <label htmlFor="deactivate-password" className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Confirm password
                </label>
                <input
                  id="deactivate-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={deactivatePassword}
                  onChange={(e) => setDeactivatePassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-md border border-line bg-canvas text-sm text-ink focus:outline-none focus:ring-2 focus:ring-danger"
                />
              </div>
              <div>
                <label htmlFor="deactivate-confirm" className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Type <span className="font-mono text-ink">DEACTIVATE</span> to confirm
                </label>
                <input
                  id="deactivate-confirm"
                  type="text"
                  required
                  value={deactivateText}
                  onChange={(e) => setDeactivateText(e.target.value)}
                  placeholder="DEACTIVATE"
                  className="w-full h-10 px-3 rounded-md border border-line bg-canvas text-sm font-mono text-ink focus:outline-none focus:ring-2 focus:ring-danger"
                />
              </div>
              {deactivateError ? (
                <p role="alert" className="text-xs text-danger">
                  {deactivateError}
                </p>
              ) : null}
              <div className="flex items-center gap-3">
                <Button type="submit" variant="danger" disabled={deactivateBusy}>
                  {deactivateBusy ? 'Deactivating...' : 'Confirm deactivation'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setShowDeactivate(false);
                    setDeactivateError(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </section>

        <CoordinationAndPrivacyPanel />
        <ModerationDashboardPanel platformRole={user.platformRole} />
        <ApiKeysAndAutomationPanel />
      </div>
    </div>
  );
}
