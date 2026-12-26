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
import { AlertTriangle, Info, X } from 'lucide-react';
import { SiteFooter } from './SiteFooter';
import { CommandPalette } from '../ui/CommandPalette';
import { NocturneSpatialShell } from '../world/NocturneSpatialShell';
import { SpatialLiteWorldMap } from '../world/SpatialLiteWorldMap';
import { WorldProvider, useWorld } from '../../app/WorldContext';
import { useTheme } from '../../app/ThemeContext';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../app/AuthContext';
import { getDistrictById, type WorldDistrictId } from '../../lib/spatialWorld';
import { resolveMasterplanDistrictForRoute } from '../../lib/nocturneNavigation';
import { NOCTURNE_MASTERPLAN_TRAVEL_EVENT, NOCTURNE_ROOM_TRAVEL_EVENT } from '../../lib/nocturneEvents';
import { getEndpointRoomByRoomId } from '../../lib/nocturneEndpointRegistry';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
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
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const { theme } = useTheme();
  const {
    activeDistrict,
    viewMode,
    workspaceMode,
    setWorkspaceMode,
    enterFocusedWorkspace,
    exitFocusedWorkspace,
    toggleFocusedWorkspace,
    hudHidden,
    isProjectSanctuary,
  } = useWorld();
  const labelRefs = useRef<Partial<Record<WorldDistrictId, HTMLButtonElement | null>>>({});
  const panelScrollRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedDistrictRef = useRef<MasterplanDistrictId | null>(null);
  const lastRoomTravelAtRef = useRef<number>(0);

  const [notice, setNotice] = useState<ActiveNotice | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);

  const focusMode = workspaceMode === 'focused' && activeDistrict !== 'home' && viewMode === 'district';

  // Real GSAP + ScrollTrigger synchronization between workspace scroll & 3D Nocturne world
  useNocturneScrollChoreography(panelScrollRef, `${pathname}:${workspaceMode}`);

  const isPrivileged = Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));
  const isAdminShell = isPrivileged && (pathname === '/admin' || pathname.startsWith('/admin/'));
  const isHomeHub = activeDistrict === 'home' && pathname === '/';
  const currentDistrict = getDistrictById(activeDistrict);

  const setFocusMode = useCallback(
    (value: boolean) => {
      if (value) enterFocusedWorkspace();
      else exitFocusedWorkspace();
    },
    [enterFocusedWorkspace, exitFocusedWorkspace],
  );

  const toggleFocusMode = useCallback(() => {
    toggleFocusedWorkspace();
  }, [toggleFocusedWorkspace]);

  useEffect(() => {
    const onRoomTravel = (e: Event) => {
      const roomId = (e as CustomEvent<{ roomId?: string }>).detail?.roomId;
      const room = roomId ? getEndpointRoomByRoomId(roomId) : undefined;
      if (room) {
        lastSyncedDistrictRef.current = room.districtId;
        lastRoomTravelAtRef.current = performance.now();
      }
    };
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    return () => window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
  }, []);

  useEffect(() => {
    if (panelScrollRef.current) {
      panelScrollRef.current.scrollTop = 0;
    }
    const targetDistrict = resolveMasterplanDistrictForRoute(pathname, search);
    if (lastSyncedDistrictRef.current === targetDistrict) return;
    if (performance.now() - lastRoomTravelAtRef.current < 1200) {
      lastSyncedDistrictRef.current = targetDistrict;
      return;
    }
    const isInitialLoad = lastSyncedDistrictRef.current === null;
    lastSyncedDistrictRef.current = targetDistrict;
    if (isInitialLoad && targetDistrict === 'central-nexus') return;
    const timer = window.setTimeout(
      () => {
        if (performance.now() - lastRoomTravelAtRef.current < 1200) return;
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId: targetDistrict } }),
        );
      },
      isInitialLoad ? 220 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [pathname, search]);

  // Toggle Focus / Split via 'F' when not typing inside an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (isHomeHub || isAdminShell || isProjectSanctuary || viewMode !== 'district') return;
      e.preventDefault();
      toggleFocusedWorkspace();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isAdminShell, isHomeHub, isProjectSanctuary, toggleFocusedWorkspace, viewMode]);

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
    [focusMode, setFocusMode, toggleFocusMode],
  );

  const showStage =
    !isHomeHub &&
    !isAdminShell &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden;
  const isFocused = showStage && workspaceMode === 'focused';
  const showNotice = !isFocused && !isAdminShell && !hudHidden && Boolean(notice && notice.id !== dismissedId);
  const panelAccent = theme === 'dark' ? currentDistrict.accentCss : currentDistrict.accentCssLight;

  // Feathered edge scrim keeping the left ~45% viewport open to the illuminated 3D district on desktop
  const destinationScrim =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(16,14,28,0) 24%, rgba(16,14,28,0.52) 44%, rgba(12,10,22,0.92) 100%)'
      : 'linear-gradient(90deg, rgba(243,241,247,0) 24%, rgba(243,241,247,0.56) 44%, rgba(243,241,247,0.95) 100%)';

  const focusedBackdrop =
    theme === 'dark'
      ? 'radial-gradient(ellipse 92% 78% at 50% 48%, rgba(14,12,24,0.92) 0%, rgba(12,10,20,0.86) 72%, rgba(10,8,18,0.78) 100%)'
      : 'radial-gradient(ellipse 92% 78% at 50% 48%, rgba(246,244,250,0.96) 0%, rgba(243,241,247,0.92) 72%, rgba(243,241,247,0.86) 100%)';

  const stageSurfaceStyle =
    theme === 'dark'
      ? isFocused
        ? { backgroundColor: 'rgba(16, 13, 26, 0.96)' }
        : { backgroundColor: 'rgba(14, 11, 24, 0.94)' }
      : isFocused
        ? { backgroundColor: 'rgba(248, 246, 252, 0.98)' }
        : { backgroundColor: 'rgba(245, 243, 250, 0.96)' };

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
      <div
        className="relative min-h-screen w-full overflow-hidden bg-canvas text-ink"
        data-workspace-mode={workspaceMode}
        data-district={activeDistrict}
      >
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

        {/* New 3-Layer NOCTURNE Spatial Operating Environment */}
        {!isAdminShell ? <NocturneSpatialShell /> : null}

        {/* Platform Notice on Atrium / Open 3D Explore Mode */}
        {showNotice && !showStage && notice ? (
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

        {/* Interactive 3D Project Sanctuary (/projects/:slug) — zero opaque webpage slab */}
        {isProjectSanctuary && !isAdminShell && viewMode === 'district' ? (
          <main id="main-content" tabIndex={-1} className="pointer-events-none fixed inset-0 z-20 focus:outline-none">
            {children}
          </main>
        ) : null}

        {/* All Other Routes — Unified Generous Split Stage or Full-Width Focus Workspace */}
        {showStage ? (
          <>
            {/* Desktop feathered right-edge scrim (keeps left ~45% open to live 3D district monument) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none fixed inset-0 z-10 transition-opacity duration-300 ${
                isFocused ? 'block' : 'hidden lg:block'
              }`}
              style={{ background: isFocused ? focusedBackdrop : destinationScrim }}
            />

            <section
              aria-label={`${currentDistrict.label} ${isFocused ? 'focused workspace' : 'workspace'}`}
              className={
                isFocused
                  ? 'fixed z-20 inset-x-0 top-[48px] bottom-0 flex flex-col overflow-hidden text-ink transition-[inset,background-color] duration-300 motion-reduce:transition-none'
                  : 'fixed z-20 inset-x-0 top-[48px] bottom-0 lg:left-auto lg:right-0 lg:w-[min(820px,59vw)] xl:w-[min(900px,56vw)] flex flex-col overflow-hidden text-ink lg:border-l lg:border-line transition-[inset,width,background-color] duration-300 motion-reduce:transition-none'
              }
              style={stageSurfaceStyle}
            >
              {/* Accent top hairline connecting workspace cleanly to active district */}
              <span
                aria-hidden="true"
                className="h-[2px] w-full shrink-0"
                style={{
                  background: `linear-gradient(90deg, ${panelAccent} 0%, transparent 65%)`,
                }}
              />

              {/* Compact mobile-only world shortcut (mobile workspaces use full width) */}
              <div className="md:hidden h-9 px-4 border-b border-line flex items-center justify-between gap-2 shrink-0 text-[11.5px]">
                <span className="font-mono text-[10.5px] text-ink-muted truncate">
                  {currentDistrict.purpose}
                </span>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('explore')}
                  className="text-accent font-medium hover:underline cursor-pointer shrink-0"
                >
                  View city
                </button>
              </div>

              {noticeBanner}

              {/* Scrollable Real Application Route Content */}
              <div ref={panelScrollRef} className="flex-1 overflow-y-auto overscroll-contain min-w-0 no-scrollbar">
                <main
                  id="main-content"
                  tabIndex={-1}
                  className={`focus:outline-none min-w-0 ${isFocused ? 'max-w-[1380px] mx-auto w-full' : 'w-full'}`}
                >
                  {children}
                </main>
                <SiteFooter />
              </div>
            </section>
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
