import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { X, Info, AlertTriangle } from 'lucide-react';
import { SiteHeader } from './SiteHeader';
import { SiteFooter } from './SiteFooter';
import { CommandPalette } from '../ui/CommandPalette';
import { apiRequest } from '../../services/api';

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
        {!focusMode ? <SiteHeader /> : null}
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
        <main className="flex-1">{children}</main>
        {!focusMode ? <SiteFooter /> : null}
        <CommandPalette />
      </div>
    </FocusModeContext.Provider>
  );
}
