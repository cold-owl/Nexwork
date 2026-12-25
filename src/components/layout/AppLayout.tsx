import {
  Component,
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { AlertTriangle, Compass, Info, PanelRightClose, X } from 'lucide-react';
import { SiteFooter } from './SiteFooter';
import { CommandPalette } from '../ui/CommandPalette';
import { SpatialWorldHud } from '../world/SpatialWorldHud';
import { SpatialLiteWorldMap } from '../world/SpatialLiteWorldMap';
import { WorldProvider, useWorld } from '../../app/WorldContext';
import { useTheme } from '../../app/ThemeContext';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../app/AuthContext';
import { getDistrictById, type WorldDistrictId } from '../../lib/spatialWorld';

const SpatialWorldCanvas = lazy(() => import('../world/SpatialWorldCanvas'));

class WorldErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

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

function SpatialWorldShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { theme } = useTheme();
  const { activeDistrict, viewMode, panelOpen, hudHidden, togglePanel, returnToHub } = useWorld();
  const labelRefs = useRef<Partial<Record<WorldDistrictId, HTMLButtonElement | null>>>({});
  const panelScrollRef = useRef<HTMLDivElement | null>(null);

  const [notice, setNotice] = useState<ActiveNotice | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [focusMode, setFocusMode] = useState(false);

  const isPrivileged = Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));
  const isAdminShell = isPrivileged && (pathname === '/admin' || pathname.startsWith('/admin/'));
  const isHomeHub = activeDistrict === 'home' && pathname === '/';
  const currentDistrict = getDistrictById(activeDistrict);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((v) => !v);
  }, []);

  useEffect(() => {
    setFocusMode(false);
    if (panelScrollRef.current) {
      panelScrollRef.current.scrollTop = 0;
    }
  }, [pathname]);

  useEffect(() => {
    let active = true;
    apiRequest<{ notices: ActiveNotice[] }>('/api/notices/active')
      .then((res) => {
        if (active && res.notices.length > 0) setNotice(res.notices[0]);
      })
      .catch(() => {
        // Notice endpoint may be unavailable or migration-pending on older builds.
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  const focusValue = useMemo(
    () => ({ focusMode, setFocusMode, toggleFocusMode }),
    [focusMode, toggleFocusMode],
  );

  const hideChrome = focusMode || isAdminShell;
  const showNotice = !hideChrome && !hudHidden && notice && notice.id !== dismissedId;
  const showFloatingPanel = !isHomeHub && !isAdminShell && viewMode === 'district' && panelOpen && !hudHidden;
  const panelBgCls =
    theme === 'dark'
      ? 'bg-[#080a0e]/92 text-ink border-line'
      : 'bg-[#f1f4f9]/95 text-ink border-line-strong';

  // Admin full-screen operational routes keep clean dedicated workspace over canvas
  if (isAdminShell) {
    return (
      <FocusModeContext.Provider value={focusValue}>
        <div className="min-h-screen bg-canvas text-ink">
          <main id="main-content" tabIndex={-1} className="focus:outline-none">
            {children}
          </main>
          <CommandPalette />
        </div>
      </FocusModeContext.Provider>
    );
  }

  return (
    <FocusModeContext.Provider value={focusValue}>
      <div className="relative min-h-screen w-full overflow-hidden bg-canvas text-ink">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-3.5 focus:py-2 focus:bg-accent-solid focus:text-white focus:text-sm focus:font-medium"
        >
          Skip to main content
        </a>

        {/* ONE PERSISTENT CONNECTED 3D ARCHITECTURAL WORLD */}
        <WorldErrorBoundary fallback={<div className="fixed inset-0 z-0"><SpatialLiteWorldMap /></div>}>
          <Suspense fallback={<div className="fixed inset-0 z-0"><SpatialLiteWorldMap /></div>}>
            <SpatialWorldCanvas labelRefs={labelRefs} />
          </Suspense>
        </WorldErrorBoundary>

        {/* Minimal Floating Spatial HUD (Replaces Traditional Sidebar) */}
        {!hideChrome ? <SpatialWorldHud labelRefs={labelRefs} /> : null}

        {/* Optional Compact Platform Notice */}
        {showNotice ? (
          <div
            role="status"
            className={`fixed top-[60px] left-1/2 -translate-x-1/2 z-30 max-w-xl w-[calc(100vw-24px)] border px-3 py-1.5 text-xs ${panelBgCls}`}
          >
            <div className="flex items-center justify-between gap-2">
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

        {/* Central Hub (/) — Unobstructed Live 3D World Entry Overlay */}
        {isHomeHub && !hudHidden && viewMode === 'district' ? (
          <main id="main-content" tabIndex={-1} className="pointer-events-none fixed inset-0 z-20 focus:outline-none">
            {children}
          </main>
        ) : null}

        {/* All Other Routes — Crisp Floating Architectural Workspace Panel Beside Open 3D Landmark */}
        {showFloatingPanel ? (
          <aside
            aria-label={`${currentDistrict.label} workspace panel`}
            className={`fixed z-20 inset-x-2 top-[58px] bottom-[66px] lg:left-auto lg:right-5 lg:top-[62px] lg:bottom-[68px] lg:w-[min(800px,55vw)] xl:w-[min(880px,56vw)] border flex flex-col overflow-hidden ${panelBgCls}`}
          >
            {/* Panel Coordinate Header Bar */}
            <div className="h-11 px-4 border-b border-line flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="font-mono text-[11px] text-accent tabular-nums shrink-0">
                  {currentDistrict.index}
                </span>
                <span className="font-display text-sm font-semibold tracking-tight text-ink truncate">
                  {currentDistrict.label}
                </span>
                <span className="hidden sm:inline font-mono text-[10px] text-ink-muted truncate">
                  {currentDistrict.subtitle}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={returnToHub}
                  className="h-7 px-2 border border-line hover:border-accent flex items-center gap-1 text-[10px] font-mono text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                  aria-label="Return to Central Hub"
                >
                  <Compass className="w-3 h-3" />
                  <span className="hidden sm:inline">Hub</span>
                </button>
                <button
                  type="button"
                  onClick={togglePanel}
                  className="h-7 px-2 border border-line hover:border-accent flex items-center gap-1 text-[10px] font-mono text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                  aria-label="Collapse panel to explore 3D landmark"
                >
                  <PanelRightClose className="w-3 h-3" />
                  <span>3D</span>
                </button>
              </div>
            </div>

            {/* Scrollable Real Application Route Content */}
            <div ref={panelScrollRef} className="flex-1 overflow-y-auto overscroll-contain min-w-0">
              <main id="main-content" tabIndex={-1} className="focus:outline-none min-w-0">
                {children}
              </main>
              <SiteFooter />
            </div>
          </aside>
        ) : null}

        <CommandPalette />
      </div>
    </FocusModeContext.Provider>
  );
}

export function AppLayout({ children }: { children: ReactNode }) {
  return (
    <WorldProvider>
      <SpatialWorldShell>{children}</SpatialWorldShell>
    </WorldProvider>
  );
}
