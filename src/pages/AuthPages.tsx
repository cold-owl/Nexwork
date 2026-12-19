import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { BRAND_CONFIG } from '../config/brand';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { sanitizeRedirectPath } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';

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
    <div className="max-w-[440px] mx-auto px-5 py-16 lg:py-24">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Sign in to {BRAND_CONFIG.name}</h1>
      <p className="mt-2 text-sm text-ink-secondary">
        Continue collaborating on your projects and contribution log.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 border border-line bg-surface rounded-lg p-6 space-y-4">
        <div>
          <label htmlFor="login-email" className="block text-xs font-medium text-ink mb-1.5">
            Email
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="login-password" className="text-xs font-medium text-ink">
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
              className="w-full h-10 pl-3 pr-10 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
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

        <p className="pt-2 text-xs text-ink-muted">
          GitHub OAuth will appear here once server credentials are configured.
        </p>
      </form>

      <p className="mt-6 text-center text-sm text-ink-secondary">
        New here?{' '}
        <Link
          to={nextPath !== '/dashboard' ? `/register?next=${encodeURIComponent(nextPath)}` : '/register'}
          className="text-accent font-medium hover:underline"
        >
          Create an account
        </Link>
      </p>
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
    <div className="max-w-[460px] mx-auto px-5 py-16 lg:py-20">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Join {BRAND_CONFIG.name}</h1>
      <p className="mt-2 text-sm text-ink-secondary">
        Create your developer profile and start collaborating on real projects.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 border border-line bg-surface rounded-lg p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="reg-name" className="block text-xs font-medium text-ink mb-1.5">
              Display name
            </label>
            <input
              id="reg-name"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
            />
          </div>
          <div>
            <label htmlFor="reg-user" className="block text-xs font-medium text-ink mb-1.5">
              Username
            </label>
            <input
              id="reg-user"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              placeholder="alex-rivera"
              className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink font-mono"
            />
          </div>
        </div>

        <div>
          <label htmlFor="reg-email" className="block text-xs font-medium text-ink mb-1.5">
            Email
          </label>
          <input
            id="reg-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
          />
        </div>

        <div>
          <label htmlFor="reg-password" className="block text-xs font-medium text-ink mb-1.5">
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
              className="w-full h-10 pl-3 pr-10 text-sm bg-canvas border border-line rounded-md text-ink"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="reg-skills" className="block text-xs font-medium text-ink mb-1.5">
            Primary skills (optional, comma-separated)
          </label>
          <input
            id="reg-skills"
            value={skillsInput}
            onChange={(e) => setSkillsInput(e.target.value)}
            placeholder="TypeScript, Rust, Design"
            className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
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

      <p className="mt-6 text-center text-sm text-ink-secondary">
        Already have an account?{' '}
        <Link
          to={nextPath !== '/dashboard' ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'}
          className="text-accent font-medium hover:underline"
        >
          Sign in
        </Link>
      </p>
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
    <div className="max-w-[440px] mx-auto px-5 py-16 lg:py-24">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Password recovery</h1>
      <p className="mt-2 text-sm text-ink-secondary">
        Enter your email address to request a recovery link.
      </p>

      <form onSubmit={handleSubmit} className="mt-8 border border-line bg-surface rounded-lg p-6 space-y-4">
        <div>
          <label htmlFor="forgot-email" className="block text-xs font-medium text-ink mb-1.5">
            Email
          </label>
          <input
            id="forgot-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
          />
        </div>
        {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
        {message ? <p role="status" className="text-xs text-ink-secondary">{message}</p> : null}
        <Button type="submit" className="w-full h-10">
          Request reset link
        </Button>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link to="/login" className="text-accent hover:underline">Back to sign in</Link>
      </p>
    </div>
  );
}

export function VerifyEmailPage() {
  return (
    <div className="max-w-[520px] mx-auto px-5 py-20 text-center">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Email verification</h1>
      <p className="mt-3 text-sm text-ink-secondary leading-relaxed">
        Verification emails are dispatched via your configured transactional email provider when deployed to production. In this preview environment, email delivery is not configured yet, so accounts remain marked unverified rather than faking confirmation.
      </p>
      <div className="mt-8">
        <LinkButton to="/dashboard" variant="secondary">
          Return to dashboard
        </LinkButton>
      </div>
    </div>
  );
}
