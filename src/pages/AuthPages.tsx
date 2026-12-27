import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { BRAND_CONFIG } from '../config/brand';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { sanitizeRedirectPath } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';
import type { PublicUser } from '../types/domain';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = sanitizeRedirectPath(searchParams.get('next'), '/dashboard');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      navigate(nextPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[460px] mx-auto px-4 py-10 lg:py-14">
      <div className="drafting-plate px-5 sm:px-7 py-7 space-y-6">
        <div className="border-b border-[var(--sketch-outline)]/28 pb-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-muted">
            Central Nexus · Member Registry
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink mt-1">
            Sign in to {BRAND_CONFIG.name}
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Continue collaborating on your projects and contribution log.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="login-email" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="nocturne-field w-full h-10 px-1 text-sm text-ink"
            />
          </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="login-password" className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">
              Password
            </label>
            <Link to="/forgot-password" className="text-xs text-accent hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="nocturne-field w-full h-10 pl-1 pr-9 text-sm text-ink"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {error ? (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        ) : null}

        <Button type="submit" disabled={loading} className="w-full h-10">
          {loading ? 'Signing in...' : 'Sign in'}
        </Button>

        <p className="pt-1 text-xs text-ink-muted">
          GitHub OAuth will appear here once server credentials are configured.
        </p>
      </form>

      <p className="text-center text-sm text-ink-secondary border-t border-[var(--sketch-outline)]/22 pt-4">
        New here?{' '}
        <Link
          to={nextPath !== '/dashboard' ? `/register?next=${encodeURIComponent(nextPath)}` : '/register'}
          className="text-accent font-medium hover:underline"
        >
          Create an account
        </Link>
      </p>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = sanitizeRedirectPath(searchParams.get('next'), '/dashboard');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [skillsInput, setSkillsInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await register({
        displayName,
        username,
        email,
        password,
        skills: skillsInput.split(',').map((s) => s.trim()).filter(Boolean),
      });
      navigate(nextPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[500px] mx-auto px-4 py-10 lg:py-14">
      <div className="drafting-plate px-5 sm:px-7 py-7 space-y-6">
        <div className="border-b border-[var(--sketch-outline)]/28 pb-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-muted">
            Central Nexus · New Registry Entry
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink mt-1">
            Join {BRAND_CONFIG.name}
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Create your developer profile and start collaborating on real projects.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reg-name" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
                Display name
              </label>
              <input
                id="reg-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Rivera"
                className="nocturne-field w-full h-10 px-1 text-sm text-ink"
              />
            </div>
            <div>
              <label htmlFor="reg-user" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
                Username
              </label>
              <input
                id="reg-user"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="alex-rivera"
                className="nocturne-field w-full h-10 px-1 text-sm text-ink font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="reg-email" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
              Email
            </label>
            <input
              id="reg-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="nocturne-field w-full h-10 px-1 text-sm text-ink"
            />
          </div>

          <div>
            <label htmlFor="reg-password" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
              Password (minimum 8 characters)
            </label>
            <div className="relative">
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="nocturne-field w-full h-10 pl-1 pr-9 text-sm text-ink"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="reg-skills" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
              Primary skills (optional, comma-separated)
            </label>
            <input
              id="reg-skills"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              placeholder="TypeScript, Rust, Design"
              className="nocturne-field w-full h-10 px-1 text-sm text-ink"
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={loading} className="w-full h-10">
            {loading ? 'Creating account...' : 'Create account'}
          </Button>

          <p className="text-xs text-ink-muted leading-relaxed">
            Passwords are salted and hashed server-side before storage. Cloudflare Turnstile protection activates automatically when keys are configured.
          </p>
        </form>

        <p className="text-center text-sm text-ink-secondary border-t border-[var(--sketch-outline)]/22 pt-4">
          Already have an account?{' '}
          <Link
            to={nextPath !== '/dashboard' ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'}
            className="text-accent font-medium hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  return (
    <div className="max-w-[460px] mx-auto px-4 py-10 lg:py-14">
      <div className="drafting-plate px-5 sm:px-7 py-7 space-y-5">
        <div className="border-b border-[var(--sketch-outline)]/28 pb-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-muted">
            Account Recovery
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink mt-1">Password recovery</h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Enter your email address to request a recovery link.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="forgot-email" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
              Email
            </label>
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="nocturne-field w-full h-10 px-1 text-sm text-ink"
            />
          </div>
          {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
          {message ? <p role="status" className="text-xs text-ink-secondary">{message}</p> : null}
          <Button type="submit" className="w-full h-10">
            Request reset link
          </Button>
        </form>
        <p className="text-center text-sm border-t border-[var(--sketch-outline)]/22 pt-4">
          <Link to="/login" className="text-accent hover:underline">Back to sign in</Link>
        </p>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get('token')?.trim() ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Strip the reset token from the address bar immediately so it does not linger in history
    if (searchParams.has('token')) {
      const next = new URLSearchParams(searchParams);
      next.delete('token');
      const qs = next.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    }
  }, [searchParams]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError('Missing reset token. Open the link from your email or request a new one.');
      return;
    }
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest<{ ok: boolean; message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      setDone(true);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="max-w-[440px] mx-auto px-5 py-20 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Password updated</h1>
        <p className="mt-3 text-sm text-ink-secondary">
          Your password has been reset and existing sessions were signed out. Sign in with your new password to continue.
        </p>
        <div className="mt-8">
          <LinkButton to="/login" variant="primary">
            Sign in
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[460px] mx-auto px-4 py-10 lg:py-14">
      <div className="drafting-plate px-5 sm:px-7 py-7 space-y-5">
        <div className="border-b border-[var(--sketch-outline)]/28 pb-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-muted">
            Account Security
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink mt-1">Set a new password</h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Choose a strong password of at least 8 characters for your {BRAND_CONFIG.name} account.
          </p>
        </div>

        {!token ? (
          <div className="space-y-4">
            <p role="alert" className="text-sm text-danger">
              This password reset link is missing its token. Request a fresh link from the recovery page.
            </p>
            <LinkButton to="/forgot-password" variant="secondary" className="w-full">
              Request new reset link
            </LinkButton>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reset-new-password" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
                New password (8+ characters)
              </label>
              <input
                id="reset-new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="nocturne-field w-full h-10 px-1 text-sm text-ink"
              />
            </div>
            <div>
              <label htmlFor="reset-confirm-password" className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted mb-1">
                Confirm new password
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="nocturne-field w-full h-10 px-1 text-sm text-ink"
              />
            </div>
            {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
            <Button type="submit" disabled={submitting} className="w-full h-10">
              {submitting ? 'Updating password...' : 'Reset password'}
            </Button>
          </form>
        )}

        <p className="text-center text-sm border-t border-[var(--sketch-outline)]/22 pt-4">
          <Link to="/login" className="text-accent hover:underline">Back to sign in</Link>
        </p>
      </div>
    </div>
  );
}

export function VerifyEmailPage() {
  const { user, refreshUser } = useAuth();
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get('token')?.trim() ?? '');
  const [status, setStatus] = useState<'idle' | 'verifying' | 'verified' | 'error'>(token ? 'verifying' : 'idle');
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!token) return;
    if (searchParams.has('token')) {
      const next = new URLSearchParams(searchParams);
      next.delete('token');
      const qs = next.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    }
    let active = true;
    apiRequest<{ ok: boolean; message: string }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        if (!active) return;
        setStatus('verified');
        setMessage(res.message);
        const me = await apiRequest<{ user: PublicUser | null }>('/api/auth/me').catch(() => null);
        if (active && me?.user) {
          refreshUser(me.user);
        }
      })
      .catch((err) => {
        if (!active) return;
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Unable to verify this email link.');
      });
    return () => {
      active = false;
    };
  }, [token, searchParams, refreshUser]);

  const handleRequestEmail = async () => {
    setSending(true);
    setMessage(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/request-email-verification', {
        method: 'POST',
      });
      setMessage(res.message);
      setStatus('idle');
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-[520px] mx-auto px-5 py-20 text-center space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Email verification</h1>
      {status === 'verifying' ? (
        <p role="status" className="text-sm text-ink-secondary">
          Verifying your email link...
        </p>
      ) : null}
      {status === 'verified' ? (
        <p role="status" className="text-sm text-ok">
          {message ?? 'Your email address has been verified.'}
        </p>
      ) : null}
      {status === 'error' && message ? (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      ) : null}
      {status === 'idle' && message ? (
        <p role="status" className="text-sm text-ink-secondary">
          {message}
        </p>
      ) : null}
      {status === 'idle' && !message ? (
        <p className="text-sm text-ink-secondary leading-relaxed">
          {user?.emailVerified
            ? 'Your email address is already verified.'
            : 'Request a single-use verification link below when an email delivery provider is configured for this environment.'}
        </p>
      ) : null}
      <div className="pt-4 flex flex-wrap items-center justify-center gap-3">
        {user && !user.emailVerified && !user.isDemo && status !== 'verified' ? (
          <Button type="button" onClick={handleRequestEmail} disabled={sending}>
            {sending ? 'Sending...' : 'Send verification email'}
          </Button>
        ) : null}
        {!user && status !== 'verifying' ? (
          <LinkButton to="/login?next=/verify-email" variant="primary">
            Sign in
          </LinkButton>
        ) : null}
        <LinkButton to="/dashboard" variant="secondary">
          Return to dashboard
        </LinkButton>
      </div>
    </div>
  );
}
