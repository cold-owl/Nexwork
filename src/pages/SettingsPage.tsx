import { useEffect, useRef, useState, type FormEvent } from 'react';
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
import { SpatialSettingsPanel } from '../components/settings/SpatialSettingsPanel';
import { isSafeHttpUrl } from '../lib/validation';
import type { IntegrationStatus } from '../types/domain';

interface GithubOAuthStatusResponse {
  configured: boolean;
  oauthReady?: boolean;
  encryptionKeyConfigured?: boolean;
  redirectUri?: string;
  scopes?: string[];
  message: string;
}

interface GithubLinkedAccount {
  login: string;
  githubUserId?: string;
  profileUrl: string;
  avatarUrl?: string | null;
  scopes?: string;
  grantedScopes?: string[];
  linkedAt: string;
  updatedAt?: string;
  hasToken?: boolean;
  capabilities?: Array<{
    id: string;
    label: string;
    reason?: string;
    description?: string;
    available: boolean;
    requiredScopes: string[];
    recommendedTier: string;
  }>;
  tiers?: Array<{
    id: string;
    label: string;
    description: string;
    scopes: string[];
  }>;
}

const GITHUB_ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'GitHub authorization was canceled. No account was linked.',
  oauth_denied: 'GitHub declined the authorization request. Please try again.',
  state_expired: 'The GitHub sign-in session expired before completion. Please try again.',
  state_reused: 'That GitHub authorization link was already used. Please start again.',
  state_mismatch: 'Could not verify the browser session for GitHub OAuth. Please try again.',
  invalid_or_expired_state: 'The GitHub sign-in state is invalid or expired. Please try again.',
  missing_state_or_code: 'GitHub returned an incomplete callback response. Please try again.',
  account_already_linked: 'This GitHub account is already linked to another Draftwork user.',
  invalid_code: 'The GitHub authorization code was invalid or expired. Please try again.',
  token_exchange_failed: 'Unable to exchange the GitHub authorization code. Please try again.',
  timeout: 'GitHub took too long to respond. Please try again.',
  profile_fetch_failed: 'Unable to load your GitHub profile after authorization. Please try again.',
  rate_limited: 'GitHub API rate limit reached. Please wait a moment and try again.',
  unconfigured: 'GitHub OAuth is not configured on this environment yet.',
  migration_pending: 'GitHub OAuth database migration has not been applied yet.',
  account_unavailable: 'Your Draftwork account is unavailable for linking right now.',
  launch_expired: 'The GitHub authorization handoff expired. Please click Connect GitHub again.',
  invalid_launch: 'The GitHub authorization handoff could not be verified. Please try again.',
};

function isSafeGithubAvatarUrl(raw: string | null | undefined): boolean {
  if (!raw || !isSafeHttpUrl(raw)) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'avatars.githubusercontent.com';
  } catch {
    return false;
  }
}

export default function SettingsPage() {
  const { user, authLoading, logout } = useAuth();
  const currentUserId = user?.id ?? null;
  const navigate = useNavigate();

  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [aiStatus, setAiStatus] = useState<{ configured: boolean; provider: string | null; model: string | null; message: string } | null>(null);
  const [githubStatus, setGithubStatus] = useState<GithubOAuthStatusResponse | null>(null);
  const [githubAccount, setGithubAccount] = useState<GithubLinkedAccount | null>(null);
  const [githubAuthUrl, setGithubAuthUrl] = useState<string | null>(null);
  const [githubNotice, setGithubNotice] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [githubBusy, setGithubBusy] = useState(false);
  const [selectedGithubTier, setSelectedGithubTier] = useState<string>('identity');
  const [githubEmails, setGithubEmails] = useState<Array<{ email: string; primary: boolean; verified: boolean }>>([]);
  const githubConnectInFlight = useRef(false);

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
    const params = new URLSearchParams(window.location.search);
    const ghOutcome = params.get('github');
    if (ghOutcome === 'connected') {
      setGithubNotice({ tone: 'success', text: 'GitHub account connected.' });
      setGithubAuthUrl(null);
    } else if (ghOutcome === 'error') {
      const reasonKey = (params.get('reason') ?? '').trim().toLowerCase();
      setGithubNotice({
        tone: 'error',
        text: GITHUB_ERROR_MESSAGES[reasonKey] ?? 'GitHub connection could not be completed. Please try again.',
      });
      setGithubAuthUrl(null);
    }
    if (ghOutcome) {
      params.delete('github');
      params.delete('login');
      params.delete('reason');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }

    // Never retain a previous account's linked GitHub identity while a new
    // account is being loaded (or after logout).
    setGithubAccount(null);
    setGithubEmails([]);

    const controller = new AbortController();
    let disposed = false;
    const isCurrent = () => !disposed && !controller.signal.aborted;
    const requestOptions = { signal: controller.signal };

    void Promise.all([
      apiRequest<IntegrationStatus>('/api/config/integrations', requestOptions).catch(() => null),
      apiRequest<{ configured: boolean; provider: string | null; model: string | null; message: string }>(
        '/api/ai/status',
        requestOptions,
      ).catch(() => null),
      apiRequest<GithubOAuthStatusResponse>('/api/github/status', requestOptions).catch(() => null),
      currentUserId
        ? apiRequest<{ account: GithubLinkedAccount | null }>('/api/github/connection', requestOptions).catch(() => null)
        : Promise.resolve(null),
    ]).then(async ([cfg, ai, gh, conn]) => {
      if (!isCurrent()) return;
      if (cfg) setIntegrations(cfg);
      if (ai) setAiStatus(ai);
      if (gh) setGithubStatus(gh);

      if (!currentUserId) {
        setGithubAccount(null);
        setGithubEmails([]);
        return;
      }

      if (!conn) return;
      setGithubAccount(conn.account);
      if (!conn.account?.hasToken) {
        setGithubEmails([]);
        return;
      }

      try {
        const profile = await apiRequest<{
          profile?: { emails?: Array<{ email: string; primary: boolean; verified: boolean }> };
        }>('/api/github/profile', requestOptions);
        if (!isCurrent()) return;
        setGithubEmails(Array.isArray(profile.profile?.emails) ? profile.profile.emails : []);
      } catch {
        if (isCurrent()) setGithubEmails([]);
      }
    });

    return () => {
      disposed = true;
      controller.abort();
    };
  }, [currentUserId]);

  const handleConnectGithub = async (tierOverride?: string) => {
    if (githubConnectInFlight.current || githubBusy) return;
    githubConnectInFlight.current = true;
    setGithubBusy(true);
    setGithubNotice(null);
    setGithubAuthUrl(null);
    const tier = tierOverride ?? selectedGithubTier ?? 'identity';
    try {
      const res = await apiRequest<{ authorizationUrl?: string; launchUrl?: string }>(
        `/api/github/oauth/start?tier=${encodeURIComponent(tier)}&returnPath=%2Fsettings`,
      );
      const targetUrl = res.launchUrl || res.authorizationUrl || '';
      if (!targetUrl || !isSafeHttpUrl(targetUrl)) {
        throw new Error('Unable to prepare a safe GitHub authorization URL.');
      }

      const inIframe = (() => {
        try {
          return window.top !== window.self;
        } catch {
          return true;
        }
      })();

      if (!inIframe) {
        window.location.assign(targetUrl);
        return;
      }

      setGithubAuthUrl(targetUrl);
      setGithubNotice({
        tone: 'info',
        text: 'Open the link below to complete GitHub authorization in a new tab.',
      });
      githubConnectInFlight.current = false;
      setGithubBusy(false);
    } catch (err) {
      setGithubNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to start GitHub OAuth.',
      });
      githubConnectInFlight.current = false;
      setGithubBusy(false);
    }
  };

  const handleDisconnectGithub = async () => {
    if (githubBusy) return;
    setGithubBusy(true);
    setGithubNotice(null);
    try {
      await apiRequest('/api/github/connection', { method: 'DELETE' });
      setGithubAccount(null);
      setGithubAuthUrl(null);
      setGithubNotice({ tone: 'success', text: 'GitHub account disconnected.' });
      const refreshed = await apiRequest<{ account: GithubLinkedAccount | null }>('/api/github/connection').catch(() => null);
      if (refreshed) setGithubAccount(refreshed.account);
    } catch (err) {
      setGithubNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to disconnect GitHub.',
      });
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
      <div className="min-h-full">
        <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10 lg:py-12 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">06 / Console</p>
            <h1 className="mt-2 font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
              Settings
            </h1>
            <p className="mt-3 text-sm text-ink-secondary max-w-xl leading-relaxed">
              Calibrate rendering fidelity and GPU depth below, or sign in to manage account security, sessions, and connected services.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <LinkButton to="/login?next=/settings" variant="primary" size="md">Sign in</LinkButton>
            <LinkButton to="/register?next=/settings" variant="secondary" size="md">
              Create account
            </LinkButton>
          </div>
        </div>
        <SpatialSettingsPanel />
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
    <div className="min-h-full">
      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10 lg:py-12 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">06 / Console</p>
          <h1 className="mt-2 font-display text-4xl font-semibold tracking-[-0.03em] text-ink">Settings</h1>
          <p className="mt-2 text-sm text-ink-secondary">
            Manage account security, active sessions, rendering calibration, and integration readiness.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/ecosystem" className="text-xs font-mono text-accent hover:text-accent-hover transition-colors whitespace-nowrap">
            Experience profile &amp; modules
          </Link>
          <LinkButton to={`/u/${user.username}`} variant="secondary" size="sm">
            <User className="w-3.5 h-3.5" />
            Edit public profile
          </LinkButton>
        </div>
      </div>

      <SpatialSettingsPanel />

      <div className="max-w-[960px] mx-auto px-5 md:px-10 py-10 space-y-8">
        {/* Account summary */}
        <section className="border-b border-line py-4">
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
        <section className="border-b border-line py-4">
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
        <section id="github" className="border-b border-line py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Github className="w-4 h-4 text-ink-muted" />
              <h2 className="text-base font-semibold text-ink">GitHub &amp; external services</h2>
            </div>
            {githubAccount ? (
              <Link to="/repositories" className="text-xs font-medium text-accent hover:underline">
                Open GitHub Hub &rarr;
              </Link>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage your connected GitHub account, permission scopes, and external service integrations.
          </p>
          <div className="mt-4 divide-y divide-line-subtle text-sm">
            <div className="py-3 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <p className="font-medium text-ink">GitHub OAuth</p>
                  {githubAccount ? (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                        {isSafeGithubAvatarUrl(githubAccount.avatarUrl) ? (
                          <img
                            src={githubAccount.avatarUrl!}
                            alt=""
                            width={24}
                            height={24}
                            className="w-6 h-6 rounded-full border border-line object-cover shrink-0"
                          />
                        ) : null}
                        <span>
                          Connected as{' '}
                          {isSafeHttpUrl(githubAccount.profileUrl) ? (
                            <a href={githubAccount.profileUrl} target="_blank" rel="noopener noreferrer" className="underline font-medium text-ink">
                              @{githubAccount.login}
                            </a>
                          ) : (
                            <span className="font-medium text-ink">@{githubAccount.login}</span>
                          )}
                        </span>
                        {githubAccount.githubUserId ? (
                          <span className="font-mono text-ink-muted">· ID {githubAccount.githubUserId}</span>
                        ) : null}
                        {githubAccount.linkedAt && !Number.isNaN(Date.parse(githubAccount.linkedAt)) ? (
                          <span className="text-ink-muted">
                            · Linked {new Date(githubAccount.linkedAt).toLocaleDateString()}
                          </span>
                        ) : null}
                      </div>
                      {githubAccount.scopes ? (
                        <p className="text-[11px] font-mono text-ink-muted">Scopes: {githubAccount.scopes}</p>
                      ) : null}
                      {githubEmails.length > 0 ? (
                        <p className="text-[11px] text-ink-muted">
                          Authorized email:{' '}
                          <span className="font-mono text-ink-secondary">
                            {(githubEmails.find((e) => e.primary) ?? githubEmails[0]).email}
                          </span>
                        </p>
                      ) : null}
                      {githubAccount.hasToken === false ? (
                        <p className="text-xs text-ink-secondary">
                          Reconnect required to refresh your stored GitHub token.
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-xs text-ink-secondary">
                      {githubStatus?.message ?? 'Checking configuration...'}
                    </p>
                  )}
                  {githubNotice ? (
                    <p
                      role={githubNotice.tone === 'error' ? 'alert' : 'status'}
                      className={
                        githubNotice.tone === 'success'
                          ? 'text-xs text-success'
                          : githubNotice.tone === 'error'
                            ? 'text-xs text-danger'
                            : 'text-xs text-ink-secondary'
                      }
                    >
                      {githubNotice.text}
                    </p>
                  ) : null}
                  {githubAuthUrl && isSafeHttpUrl(githubAuthUrl) ? (
                    <p className="text-xs">
                      <a
                        href={githubAuthUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-accent hover:text-accent-hover"
                      >
                        Continue to GitHub authorization &rarr;
                      </a>
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {githubAccount ? (
                    <>
                      {githubAccount.hasToken === false && githubStatus?.oauthReady ? (
                        <Button type="button" variant="secondary" size="sm" disabled={githubBusy} onClick={() => handleConnectGithub()}>
                          {githubBusy ? 'Redirecting…' : 'Reconnect GitHub'}
                        </Button>
                      ) : null}
                      <Button type="button" variant="secondary" size="sm" disabled={githubBusy} onClick={handleDisconnectGithub}>
                        Disconnect
                      </Button>
                    </>
                  ) : githubStatus?.configured && githubStatus.oauthReady ? (
                    <Button type="button" variant="secondary" size="sm" disabled={githubBusy} onClick={() => handleConnectGithub()}>
                      {githubBusy ? 'Redirecting…' : 'Connect GitHub'}
                    </Button>
                  ) : (
                    <span className="font-mono text-xs text-ink-muted">
                      {githubStatus?.configured && githubStatus.encryptionKeyConfigured === false
                        ? 'Encryption key missing'
                        : githubStatus?.configured
                          ? 'Credentials set'
                          : 'Not configured'}
                    </span>
                  )}
                </div>
              </div>

              {githubStatus?.oauthReady ? (
                <div className="border-b border-line py-4.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-ink">Permission tier {githubAccount ? '(reauthorize to upgrade)' : '(optional)'}</p>
                    <select
                      aria-label="GitHub permission tier"
                      value={selectedGithubTier}
                      onChange={(e) => setSelectedGithubTier(e.target.value)}
                      className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs text-ink"
                    >
                      <option value="identity">Identity only (read:user user:email)</option>
                      <option value="public_dev">Public development (read:user user:email public_repo workflow)</option>
                      <option value="full_dev">Full repositories &amp; CI (repo workflow notifications read:packages)</option>
                      <option value="org_security">Org, Projects &amp; Security (repo workflow read:org notifications read:project security_events read:packages)</option>
                    </select>
                  </div>
                  {githubAccount ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-ink-muted">
                        Request additional GitHub OAuth scopes only when you need private repos, PR merges, Actions, Projects v2, or security insights.
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={githubBusy}
                        onClick={() => handleConnectGithub(selectedGithubTier)}
                      >
                        {githubBusy ? 'Redirecting…' : 'Reauthorize with tier'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {githubAccount?.capabilities && githubAccount.capabilities.length > 0 ? (
                <div className="rounded-md border border-line overflow-hidden">
                  <div className="px-3.5 py-2 bg-canvas border-b border-line text-[11px] font-medium text-ink-muted uppercase tracking-wide">
                    Live GitHub capabilities
                  </div>
                  <div className="divide-y divide-line-subtle">
                    {githubAccount.capabilities.map((cap) => (
                      <div key={cap.id} className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-ink">{cap.label}</p>
                          <p className="text-[11px] text-ink-muted truncate">{cap.reason ?? cap.description}</p>
                        </div>
                        <span className={`font-mono text-[11px] whitespace-nowrap ${cap.available ? 'text-success' : 'text-ink-muted'}`}>
                          {cap.id === 'copilot_tooling' ? 'Not available' : cap.available ? 'Enabled' : 'Scope required'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-ink">AI Engineering Assistant</p>
                <p className="text-xs text-ink-secondary mt-0.5">
                  {aiStatus?.message ?? 'Checking configuration...'}
                </p>
              </div>
              <span className="font-mono text-xs text-ink-muted">
                {aiStatus?.configured ? `${aiStatus.provider} · active` : 'Not configured'}
              </span>
            </div>
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-ink">Transactional email</p>
                <p className="text-xs text-ink-secondary mt-0.5">
                  {integrations?.emailDeliveryConfigured
                    ? `Active provider: ${integrations.emailProvider === 'gmail' ? 'Gmail API (HTTPS gmail.send)' : integrations.emailProvider === 'resend' ? 'Resend' : 'configured'}.`
                    : 'Password resets and email verification await server email provider configuration (Gmail API or Resend).'}
                </p>
              </div>
              <span className="font-mono text-xs text-ink-muted">
                {integrations?.emailDeliveryConfigured
                  ? integrations.emailProvider === 'gmail'
                    ? 'Gmail API'
                    : integrations.emailProvider === 'resend'
                      ? 'Resend'
                      : 'Configured'
                  : 'Deferred'}
              </span>
            </div>
          </div>
        </section>

        {/* Sessions */}
        <section className="border-b border-line py-4">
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
        <section className="border-b border-line -danger/30 py-4">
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
