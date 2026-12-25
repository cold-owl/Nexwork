import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Bell, Menu, Moon, Search, Sun, X } from 'lucide-react';
import { BRAND_CONFIG } from '../../config/brand';
import { useTheme } from '../../app/ThemeContext';
import { useAuth } from '../../app/AuthContext';
import { LinkButton } from '../ui/Button';
import { getPrimaryNavItems } from '../../lib/navigation';

function DraftworkMonolithMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <polygon points="12,2 21,7 12,12 3,7" stroke="currentColor" strokeWidth="1.5" />
      <polygon points="3,7 12,12 12,22 3,17" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.5" />
      <polygon points="21,7 12,12 12,22 21,17" stroke="var(--accent)" strokeWidth="1.5" />
    </svg>
  );
}

const REALM_LINKS = [
  { to: '/dashboard', label: 'Workspace' },
  { to: '/wallet', label: 'Wallet' },
  { to: '/gaming', label: 'Gaming' },
  { to: '/nysor', label: 'Nysor' },
  { to: '/settings', label: 'Settings' },
];

export function SiteHeader() {
  const { theme, toggleTheme } = useTheme();
  const { user, authLoading, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navItems = getPrimaryNavItems(user, authLoading);

  const handleLogout = async () => {
    await logout();
    setMobileOpen(false);
    navigate('/');
  };

  return (
    <>
      {/* Desktop Vertical Architectural Rail */}
      <aside
        aria-label="Draftwork navigation rail"
        className="hidden lg:flex lg:fixed lg:inset-y-0 lg:left-0 lg:w-[224px] lg:flex-col arch-rail border-r border-line z-40"
      >
        {/* Brand Monolith */}
        <div className="h-[68px] px-5 flex items-center justify-between border-b border-line shrink-0">
          <Link
            to="/"
            className="flex items-center gap-2.5 font-display text-[17px] font-bold tracking-[-0.03em] text-ink whitespace-nowrap shrink-0"
          >
            <DraftworkMonolithMark />
            <span>{BRAND_CONFIG.name}</span>
          </Link>
        </div>

        {/* Numbered Architectural Index */}
        <div className="flex-1 overflow-y-auto px-4 py-6 space-y-7">
          <nav aria-label="Primary navigation" className="space-y-1">
            <p className="px-2 pb-2 text-[11px] font-mono text-ink-muted tracking-wide">
              Atlas
            </p>
            {navItems.map((item, idx) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `group relative flex items-center justify-between px-2 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`h-[1.5px] transition-all duration-150 ${
                          isActive
                            ? 'w-4 bg-accent'
                            : 'w-1.5 bg-line-strong group-hover:w-3 group-hover:bg-ink-secondary'
                        }`}
                      />
                      <span>{item.label}</span>
                    </span>
                    <span className={`font-mono text-[10px] tabular-nums ${isActive ? 'text-accent' : 'text-ink-muted'}`}>
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          <nav aria-label="Ecosystem realms" className="pt-5 border-t border-line space-y-1">
            <p className="px-2 pb-2 text-[11px] font-mono text-ink-muted tracking-wide">
              Realms
            </p>
            {REALM_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `group relative flex items-center gap-2.5 px-2 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      aria-hidden="true"
                      className={`h-[1.5px] transition-all duration-150 ${
                        isActive
                          ? 'w-4 bg-accent'
                          : 'w-1.5 bg-line-strong group-hover:w-3 group-hover:bg-ink-secondary'
                      }`}
                    />
                    <span>{item.label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Utility Dock */}
        <div className="border-t border-line p-4 space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/search"
              aria-label="Search Draftwork (Ctrl+K or Cmd+K to jump)"
              title="Search (Ctrl/⌘K)"
              className="flex-1 h-9 px-2.5 flex items-center justify-between text-xs text-ink-secondary hover:text-ink border border-line hover:border-line-strong rounded-[2px] transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="w-3.5 h-3.5" />
                <span>Jump</span>
              </span>
              <span className="font-mono text-[10px] text-ink-muted">⌘K</span>
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="w-9 h-9 flex items-center justify-center text-ink-secondary hover:text-ink border border-line hover:border-line-strong rounded-[2px] transition-colors cursor-pointer shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>

          {user ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <Link
                  to={`/u/${user.username}`}
                  className="text-xs font-medium text-ink hover:text-accent truncate"
                >
                  {user.displayName}
                </Link>
                <Link
                  to="/notifications"
                  aria-label="Notifications"
                  className="text-ink-muted hover:text-ink transition-colors shrink-0"
                >
                  <Bell className="w-3.5 h-3.5" />
                </Link>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full h-8 text-xs font-medium text-ink-secondary hover:text-ink border border-line hover:border-line-strong rounded-[2px] transition-colors cursor-pointer"
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <LinkButton to="/login" variant="secondary" size="sm" className="w-full">
                Sign in
              </LinkButton>
              <LinkButton to="/register" variant="primary" size="sm" className="w-full">
                Join
              </LinkButton>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Compact Header (< lg) */}
      <header className="lg:hidden sticky top-0 z-40 h-14 border-b border-line bg-canvas flex items-center justify-between px-4">
        <Link
          to="/"
          className="flex items-center gap-2 font-display text-[16px] font-bold tracking-[-0.03em] text-ink whitespace-nowrap shrink-0"
        >
          <DraftworkMonolithMark />
          <span>{BRAND_CONFIG.name}</span>
        </Link>

        <div className="flex items-center gap-1">
          <Link
            to="/search"
            aria-label="Search Draftwork"
            className="w-10 h-10 flex items-center justify-center text-ink-secondary hover:text-ink"
          >
            <Search className="w-4 h-4" />
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="w-10 h-10 flex items-center justify-center text-ink-secondary hover:text-ink cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="w-10 h-10 flex items-center justify-center text-ink hover:bg-surface-hover rounded-[2px] cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Full-Height Architectural Drawer */}
      {mobileOpen ? (
        <div className="lg:hidden fixed inset-x-0 top-14 bottom-0 z-50 bg-canvas border-t border-line overflow-y-auto px-5 py-6 flex flex-col justify-between">
          <div className="space-y-6">
            <nav aria-label="Mobile primary navigation" className="divide-y divide-line border-y border-line">
              {navItems.map((item, idx) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `min-h-[48px] flex items-center justify-between text-base font-display font-semibold tracking-tight ${
                      isActive ? 'text-accent' : 'text-ink'
                    }`
                  }
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                </NavLink>
              ))}
            </nav>

            <nav aria-label="Mobile ecosystem realms" className="grid grid-cols-2 gap-x-4 gap-y-2">
              {REALM_LINKS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `min-h-[44px] flex items-center text-sm font-medium border-b border-line ${
                      isActive ? 'text-accent border-accent' : 'text-ink-secondary'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="pt-6">
            {user ? (
              <div className="space-y-2">
                <Link
                  to={`/u/${user.username}`}
                  onClick={() => setMobileOpen(false)}
                  className="block py-2 text-sm font-medium text-ink"
                >
                  {user.displayName} (@{user.username})
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full min-h-[44px] border border-line text-sm font-medium text-ink-secondary rounded-[2px]"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <LinkButton to="/login" variant="secondary" size="lg" className="w-full">
                  Sign in
                </LinkButton>
                <LinkButton to="/register" variant="primary" size="lg" className="w-full">
                  Join
                </LinkButton>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
