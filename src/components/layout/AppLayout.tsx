import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { X, Info, AlertTriangle } from 'lucide-react';
import { SiteHeader } from './SiteHeader';
import { AdminWorkspaceLayout } from './AdminWorkspaceLayout';
import { SiteFooter } from './SiteFooter';
import { CommandPalette } from '../ui/CommandPalette';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../app/AuthContext';

interface ActiveNotice {
  id: string;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'maintenance';
}

interface FocusModeContextValue {
  focusMode: boolean;
  setFocusMode: (value: boolean) => void;
  toggleFocusMode: () => void;
}

const FocusModeContext = createContext<FocusModeContextValue>({
  focusMode: false,
  setFocusMode: () => {},
  toggleFocusMode: () => {},
});

export function useFocusMode(): FocusModeContextValue {
  return useContext(FocusModeContext);
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const isAdminWorkspace = isAdminRoute && (user?.platformRole === 'admin' || user?.platformRole === 'moderator');
  const [notice, setNotice] = useState<ActiveNotice | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [focusMode, setFocusMode] = useState(false);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((v) => !v);
  }, []);

  useEffect(() => {
    setFocusMode(false);
  }, [pathname]);

  useEffect(() => {
    let active = true;
    apiRequest<{ notices: ActiveNotice[] }>('/api/notices/active')
      .then((res) => {
        if (active && res.notices.length > 0) setNotice(res.notices[0]);
      })
      .catch(() => {
        // Notice endpoint may be unavailable or migration-pending on older Worker builds.
      });
    return () => {
      active = false;
    };
  }, []);

  const focusValue = useMemo(
    () => ({ focusMode, setFocusMode, toggleFocusMode }),
    [focusMode, toggleFocusMode],
  );

  const showNotice = !focusMode && notice && notice.id !== dismissedId;

  return (
    <FocusModeContext.Provider value={focusValue}>
      <div className="min-h-screen flex flex-col bg-canvas text-ink">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-3.5 focus:py-2 focus:rounded-md focus:bg-accent-solid focus:text-white focus:text-sm focus:font-medium"
        >
          Skip to main content
        </a>
        {!focusMode && !isAdminWorkspace ? <SiteHeader /> : null}
        {showNotice ? (
          <div
            role="status"
            className={`border-b border-line px-4 py-2 text-xs ${
              notice.severity === 'maintenance'
                ? 'bg-danger/10 text-ink'
                : notice.severity === 'warning'
                  ? 'bg-accent/10 text-ink'
                  : 'bg-surface-muted text-ink'
            }`}
          >
            <div className="mx-auto max-w-7xl flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {notice.severity === 'info' ? (
                  <Info className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-accent shrink-0" />
                )}
                <span className="font-semibold shrink-0">{notice.title}</span>
                <span className="text-ink-muted truncate">{notice.body}</span>
              </div>
              <button
                type="button"
                onClick={() => setDismissedId(notice.id)}
                className="p-1 text-ink-muted hover:text-ink shrink-0 cursor-pointer"
                aria-label="Dismiss platform notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : null}
        <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
          {isAdminWorkspace ? <AdminWorkspaceLayout>{children}</AdminWorkspaceLayout> : children}
        </main>
        {!focusMode && !isAdminWorkspace ? <SiteFooter /> : null}
        <CommandPalette />
      </div>
    </FocusModeContext.Provider>
  );
}
