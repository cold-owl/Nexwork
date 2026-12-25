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
import { useNocturneScrollChoreography } from '../motion/NocturneScrollChoreography';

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

  // Real GSAP + ScrollTrigger synchronization between workspace scroll & 3D Nocturne world
  useNocturneScrollChoreography(panelScrollRef, `${pathname}:${panelOpen}`);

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
  const showNotice = !hideChrome && !hudHidden && Boolean(notice && notice.id !== dismissedId);
  const showFloatingPanel = !isHomeHub && !isAdminShell && viewMode === 'district' && panelOpen && !hudHidden;
  const panelAccent = theme === 'dark' ? currentDistrict.accentCss : currentDistrict.accentCssLight;

  // Seamless open void scrim — NO boxed border, NO rounded rectangle frame, NO drop shadow, NO backdrop-filter
  const openScrimDesktop =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(6,4,10,0) 0%, rgba(8,6,13,0.72) 10%, rgba(8,6,13,0.92) 24%, rgba(8,6,13,0.97) 100%)'
      : 'linear-gradient(90deg, rgba(243,241,247,0) 0%, rgba(243,241,247,0.82) 10%, rgba(243,241,247,0.96) 26%, rgba(243,241,247,0.99) 100%)';

  const openScrimMobile =
    theme === 'dark'
      ? 'linear-gradient(180deg, rgba(8,6,13,0.88) 0%, rgba(8,6,13,0.96) 14%, rgba(8,6,13,0.98) 100%)'
      : 'linear-gradient(180deg, rgba(243,241,247,0.92) 0%, rgba(243,241,247,0.98) 14%, rgba(243,241,247,0.99) 100%)';

  const noticeBanner = showNotice && notice ? (
    <div
      role="status"
      className="border-b border-line px-5 sm:px-8 py-2 text-xs text-ink shrink-0"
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
          className="w-8 h-8 -mr-1.5 flex items-center justify-center text-ink-muted hover:text-ink shrink-0 cursor-pointer"
          aria-label="Dismiss platform notice"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  ) : null;

  // Admin full-screen operational routes keep clean dedicated workspace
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

        {/* ONE PERSISTENT CONNECTED 3D SCULPTURAL WORLD */}
        <WorldErrorBoundary fallback={<div className="fixed inset-0 z-0"><SpatialLiteWorldMap /></div>}>
          <Suspense fallback={<div className="fixed inset-0 z-0"><SpatialLiteWorldMap /></div>}>
            <SpatialWorldCanvas labelRefs={labelRefs} />
          </Suspense>
        </WorldErrorBoundary>

        {/* Minimal Floating Spatial HUD */}
        {!hideChrome ? <SpatialWorldHud labelRefs={labelRefs} /> : null}

        {/* Platform Notice on Atrium / Open 3D Mode */}
        {showNotice && !showFloatingPanel && notice ? (
          <div
            role="status"
            className="fixed top-[60px] left-1/2 -translate-x-1/2 z-30 max-w-xl w-[calc(100vw-32px)] border-b border-line-strong px-2 py-2 text-xs text-ink"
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
                className="w-8 h-8 -mr-1.5 flex items-center justify-center text-ink-muted hover:text-ink shrink-0 cursor-pointer"
                aria-label="Dismiss platform notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {/* Atrium (/) — Unobstructed Live 3D World Entry Overlay */}
        {isHomeHub && !hudHidden && viewMode === 'district' ? (
          <main id="main-content" tabIndex={-1} className="pointer-events-none fixed inset-0 z-20 focus:outline-none">
            {children}
          </main>
        ) : null}

        {/* All Other Routes — Seamless Borderless Open Workspace Emerging From The Void */}
        {showFloatingPanel ? (
          <>
            {/* Wide feathered void scrim — dissolves cleanly into the 3D scene with zero box edge */}
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-y-0 right-0 w-full lg:w-[70vw] xl:w-[68vw] z-10 hidden lg:block"
              style={{ background: openScrimDesktop }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-10 lg:hidden"
              style={{ background: openScrimMobile }}
            />

            <aside
              key={activeDistrict}
              aria-label={`${currentDistrict.label} workspace panel`}
              className="panel-reveal fixed z-20 inset-x-0 top-[54px] bottom-[52px] lg:left-auto lg:right-0 lg:top-[58px] lg:bottom-[56px] lg:w-[min(860px,59vw)] xl:w-[min(960px,60vw)] flex flex-col overflow-hidden text-ink"
            >
              {/* Single minimalist top context datum line — zero rectangular frame */}
              <div className="relative min-h-[46px] px-5 sm:px-8 lg:px-10 border-b border-line flex items-center justify-between gap-3 shrink-0">
                <span
                  aria-hidden="true"
                  className="absolute bottom-[-1px] left-5 sm:left-8 lg:left-10 w-24 h-[1.5px] transition-colors duration-300"
                  style={{
                    background: `linear-gradient(90deg, ${panelAccent} 0%, transparent 100%)`,
                  }}
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: panelAccent }}
                  />
                  <span className="font-display text-[13.5px] font-semibold tracking-[-0.02em] text-ink truncate">
                    {currentDistrict.label}
                  </span>
                  <span className="hidden sm:inline text-[12px] text-ink-muted truncate">
                    / {currentDistrict.purpose}
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={returnToHub}
                    className="h-8 px-1 flex items-center gap-1.5 text-[11.5px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                    aria-label="Return to Atrium"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Atrium</span>
                  </button>
                  <button
                    type="button"
                    onClick={togglePanel}
                    className="h-8 px-1 flex items-center gap-1.5 text-[11.5px] font-medium text-ink-secondary hover:text-accent transition-colors cursor-pointer"
                    aria-label="Collapse panel to explore 3D sculpture"
                  >
                    <PanelRightClose className="w-3.5 h-3.5" />
                    <span>3D</span>
                  </button>
                </div>
              </div>

              {noticeBanner}

              {/* Scrollable Real Application Route Content */}
              <div ref={panelScrollRef} className="flex-1 overflow-y-auto overscroll-contain min-w-0 no-scrollbar">
                <main id="main-content" tabIndex={-1} className="focus:outline-none min-w-0">
                  {children}
                </main>
                <SiteFooter />
              </div>
            </aside>
          </>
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
