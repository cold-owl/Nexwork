import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Bell, Menu, Moon, Search, Sun, X } from 'lucide-react';
import { BRAND_CONFIG } from '../../config/brand';
import { useTheme } from '../../app/ThemeContext';
import { useAuth } from '../../app/AuthContext';
import { LinkButton } from '../ui/Button';

const NAV_ITEMS = [
  { to: '/discover', label: 'Explore' },
  { to: '/network', label: 'Network' },
  { to: '/community', label: 'Community' },
  { to: '/mentorship', label: 'Learn' },
  { to: '/gaming', label: 'Gaming' },
  { to: '/organizations', label: 'Organizations' },
];

export function SiteHeader() {
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    setMobileOpen(false);
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/95 backdrop-blur-sm">
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 h-[60px] flex items-center justify-between gap-8">
        {/* Zone 1: Single wordmark */}
        <Link
          to="/"
          className="text-[17px] font-semibold tracking-tight text-ink whitespace-nowrap shrink-0"
        >
          {BRAND_CONFIG.name}
        </Link>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-5">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isActive ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {item.label}
                  {isActive ? (
                    <span className="absolute left-0 right-0 -bottom-[19px] h-[2px] bg-accent" />
                  ) : null}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Zone 3: Search + Theme + Auth actions */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          <Link
            to="/search"
            aria-label="Search Draftwork (Ctrl+K or Cmd+K to jump)"
            title="Search (Ctrl/⌘K to jump)"
            className="w-8 h-8 rounded-md flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
          >
            <Search className="w-4 h-4" />
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="w-8 h-8 rounded-md flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {user ? (
            <>
              <Link
                to="/notifications"
                aria-label="Notifications"
                title="Notifications"
                className="w-8 h-8 rounded-md flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors shrink-0"
              >
                <Bell className="w-4 h-4" />
              </Link>
              <LinkButton to="/dashboard" variant="primary" size="sm">
                Dashboard
              </LinkButton>
              {user.platformRole === 'admin' ? (
                <Link
                  to="/admin"
                  className="px-2.5 py-1.5 rounded-md text-sm font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
                >
                  Admin
                </Link>
              ) : null}
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="text-sm font-medium text-ink-secondary hover:text-ink whitespace-nowrap shrink-0 px-2 py-1"
              >
                Sign in
              </Link>
              <LinkButton to="/register" variant="primary" size="sm">
                Join
              </LinkButton>
            </>
          )}
        </div>

        {/* Mobile menu control */}
        <div className="flex md:hidden items-center gap-1">
          <Link
            to="/search"
            aria-label="Search Draftwork"
            className="w-10 h-10 rounded-md flex items-center justify-center text-ink-secondary hover:text-ink"
          >
            <Search className="w-4 h-4" />
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="w-10 h-10 rounded-md flex items-center justify-center text-ink-secondary hover:text-ink"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="w-10 h-10 rounded-md flex items-center justify-center text-ink hover:bg-surface-hover"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div className="md:hidden border-t border-line bg-canvas px-5 py-4">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `py-2.5 px-2 text-sm font-medium rounded-md ${
                    isActive ? 'text-ink bg-surface' : 'text-ink-secondary'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <div className="my-2 border-t border-line" />
            {user ? (
              <>
                {user.platformRole === 'admin' ? (
                  <Link
                    to="/admin"
                    onClick={() => setMobileOpen(false)}
                    className="py-2.5 px-2 text-sm font-semibold text-ink"
                  >
                    Admin
                  </Link>
                ) : null}
                <Link
                  to="/dashboard"
                  onClick={() => setMobileOpen(false)}
                  className="py-2.5 px-2 text-sm font-medium text-ink"
                >
                  Dashboard
                </Link>
                <Link
                  to="/notifications"
                  onClick={() => setMobileOpen(false)}
                  className="py-2.5 px-2 text-sm font-medium text-ink-secondary"
                >
                  Notifications
                </Link>
                <Link
                  to="/settings"
                  onClick={() => setMobileOpen(false)}
                  className="py-2.5 px-2 text-sm font-medium text-ink-secondary"
                >
                  Settings
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="py-2.5 px-2 text-left text-sm font-medium text-ink-secondary"
                >
                  Sign out
                </button>
              </>
            ) : (
              <div className="flex items-center gap-3 pt-1">
                <LinkButton to="/login" variant="secondary" size="md" className="flex-1">
                  Sign in
                </LinkButton>
                <LinkButton to="/register" variant="primary" size="md" className="flex-1">
                  Join
                </LinkButton>
              </div>
            )}
          </nav>
        </div>
      ) : null}
    </header>
  );
}
