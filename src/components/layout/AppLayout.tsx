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
import { IllustratedSpatialHud } from '../world/IllustratedSpatialHud';
import { ArchitecturalRoomStage } from '../world/ArchitecturalRoomStage';
import { SpatialLiteWorldMap } from '../world/SpatialLiteWorldMap';
import { WorldProvider, useWorld } from '../../app/WorldContext';
import { useSpatial } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../app/AuthContext';
import { getDistrictById, type WorldDistrictId } from '../../lib/spatialWorld';
import { resolveMasterplanDistrictForRoute } from '../../lib/nocturneNavigation';
import {
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  type SpatialTransitionSnapshot,
} from '../../lib/nocturneEvents';
import { getEndpointRoomByRoomId, resolveEndpointRoomForUrl } from '../../lib/nocturneEndpointRegistry';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import { formatEconomyBoundaryLabel } from '../../lib/spatialInteractionRegistry';
import {
  DISTRICT_SPATIAL_THEMES,
  classifyTransitionType,
  resolveSurfacePresentation,
} from '../../lib/spatialTransitionManager';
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
    worldFallback,
  } = useWorld();
  const { capabilities } = useSpatial();
  const labelRefs = useRef<Partial<Record<WorldDistrictId, HTMLButtonElement | null>>>({});
  const panelScrollRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedDistrictRef = useRef<MasterplanDistrictId | null>(null);
  const lastRoomTravelAtRef = useRef<number>(0);
  const lastWorkspaceModeRef = useRef<'explore' | 'destination' | 'focused'>(workspaceMode);
  const lastRoomIdRef = useRef<string | null>(null);

  const [notice, setNotice] = useState<ActiveNotice | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);

  const focusMode = workspaceMode === 'focused' && activeDistrict !== 'home' && viewMode === 'district';

  // Real GSAP + ScrollTrigger synchronization between workspace scroll & 3D Nocturne world
  useNocturneScrollChoreography(panelScrollRef, `${pathname}:${workspaceMode}`);

  const isPrivileged = Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));
  const isAdminShell = isPrivileged && (pathname === '/admin' || pathname.startsWith('/admin/'));
  const isHomeHub = activeDistrict === 'home' && pathname === '/';
  const currentDistrict = getDistrictById(activeDistrict);
  const currentMasterplanDistrict = useMemo(
    () => resolveMasterplanDistrictForRoute(pathname, search),
    [pathname, search],
  );
  const currentRoom = useMemo(
    () => resolveEndpointRoomForUrl(pathname, search),
    [pathname, search],
  );
  const spatialTheme = DISTRICT_SPATIAL_THEMES[currentMasterplanDistrict];
  const economyLabel = formatEconomyBoundaryLabel(currentRoom.economyBoundary ?? null);
  const presentation = resolveSurfacePresentation({
    districtId: currentMasterplanDistrict,
    workspaceMode,
    isProjectSanctuary,
    roomInterfaceMode: currentRoom.interfaceMode,
    worldFallback,
  });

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
    const targetRoom = resolveEndpointRoomForUrl(pathname, search);
    const prevDistrict = lastSyncedDistrictRef.current;
    const prevMode = lastWorkspaceModeRef.current;
    const prevRoomId = lastRoomIdRef.current;
    const isInitialLoad = prevDistrict === null;

    lastWorkspaceModeRef.current = workspaceMode;
    lastRoomIdRef.current = targetRoom.roomId;

    if (!isInitialLoad && (prevDistrict !== targetDistrict || prevMode !== workspaceMode || prevRoomId !== targetRoom.roomId)) {
      const transitionType = classifyTransitionType({
        fromDistrictId: prevDistrict,
        toDistrictId: targetDistrict,
        fromWorkspaceMode: prevMode,
        toWorkspaceMode: workspaceMode,
        sameRoomEntityChange: prevRoomId !== targetRoom.roomId && prevDistrict === targetDistrict,
      });
      if (!capabilities.reducedMotion) {
        window.dispatchEvent(
          new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
            detail: {
              type: transitionType,
              phase: 'transitioning',
              label: transitionType === 'environmental' ? targetRoom.buildingName : targetRoom.roomName,
              toDistrictId: targetDistrict,
              progress: transitionType === 'environmental' ? 0.28 : 0.45,
            },
          }),
        );
      }
    }

    if (lastSyncedDistrictRef.current === targetDistrict) return;
    if (performance.now() - lastRoomTravelAtRef.current < 1200) {
      lastSyncedDistrictRef.current = targetDistrict;
      return;
    }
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
  }, [pathname, search, workspaceMode, capabilities.reducedMotion]);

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
  const panelAccent = spatialTheme.accentHex || (theme === 'dark' ? currentDistrict.accentCss : currentDistrict.accentCssLight);

  const stageSurfaceStyle = {
    backgroundColor: 'var(--bg)',
  };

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

        {/* Unified 2.5D Illustrated Spatial HUD */}
        {!isAdminShell ? <IllustratedSpatialHud /> : null}

        {/* Platform Notice on Atrium / Open 3D Explore Mode */}
        {showNotice && !showStage && notice ? (
          <div
            role="status"
            className="fixed top-[60px] md:top-[64px] left-1/2 -translate-x-1/2 z-30 max-w-xl w-[calc(100vw-32px)] bg-canvas/92 border-b border-[var(--sketch-outline)]/35 px-3.5 py-2 text-xs text-ink"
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

        {/* All Other Routes — One Unified 2.5D Physical Architectural Room Enclosure */}
        {showStage ? (
          <>
            {/* Continuous Top Coffered Timber & Limestone Ceiling Beam (spans full 100vw room) */}
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 top-[44px] z-30 h-[20px] border-b-2 border-[var(--sketch-outline)]/55 flex items-stretch"
              style={{
                background:
                  theme === 'dark'
                    ? 'linear-gradient(180deg, #2b263d 0%, #1d1b2c 100%)'
                    : 'linear-gradient(180deg, #d7c4a5 0%, #bda37d 100%)',
              }}
            >
              <div className="flex-1 flex items-center justify-around">
                {Array.from({ length: 12 }).map((_, i) => (
                  <span
                    key={i}
                    className="h-full w-[1px] bg-[var(--sketch-outline)]/22"
                  />
                ))}
              </div>
              <span
                className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px] opacity-75"
                style={{ backgroundColor: panelAccent }}
              />
            </div>

            {/* Desktop Monumental Arched Gallery Window framing the live 3D world directly inside the room's left wall */}
            {!isFocused ? (
              <div
                aria-hidden="true"
                className="pointer-events-none fixed left-0 top-[64px] bottom-[30px] w-[38vw] z-20 hidden lg:block overflow-hidden"
              >
                {/* Curved limestone arch spandrels, voussoir ring, keystone, reveal jambs & subtle iron mullions */}
                <svg
                  viewBox="0 0 480 760"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full"
                >
                  {/* Solid wall spandrel around the semicircular arched window opening */}
                  <path
                    d="M0,0 H480 V760 H460 V215 C460,92 362,28 240,28 C118,28 20,92 20,215 V760 H0 Z"
                    fill="var(--bg)"
                  />
                  {/* Outer fluted jamb shadow lines */}
                  <path
                    d="M20,760 V215 C20,92 118,28 240,28 C362,28 460,92 460,215 V760"
                    fill="none"
                    stroke="var(--sketch-outline)"
                    strokeWidth="3.5"
                    strokeOpacity="0.68"
                  />
                  {/* Inner recessed stone reveal ring */}
                  <path
                    d="M32,760 V218 C32,106 125,44 240,44 C355,44 448,106 448,218 V760"
                    fill="none"
                    stroke="var(--sketch-outline)"
                    strokeWidth="1.5"
                    strokeOpacity="0.38"
                  />
                  {/* Voussoir masonry radial joints along the arch crown */}
                  {[-65, -44, -22, 0, 22, 44, 65].map((deg) => {
                    const rad = ((deg - 90) * Math.PI) / 180;
                    const x1 = 240 + Math.cos(rad) * 204;
                    const y1 = 212 + Math.sin(rad) * 168;
                    const x2 = 240 + Math.cos(rad) * 226;
                    const y2 = 212 + Math.sin(rad) * 190;
                    return (
                      <line
                        key={deg}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="var(--sketch-outline)"
                        strokeWidth="1.2"
                        strokeOpacity="0.32"
                      />
                    );
                  })}
                  {/* Carved keystone at arch apex */}
                  <polygon
                    points="226,18 254,18 249,48 231,48"
                    fill={theme === 'dark' ? '#36314c' : '#e5d4b6'}
                    stroke="var(--sketch-outline)"
                    strokeWidth="2"
                    strokeOpacity="0.6"
                  />
                  {/* Delicate iron window muntins framing the live 3D vista */}
                  <line x1="240" y1="48" x2="240" y2="760" stroke="var(--sketch-outline)" strokeWidth="1.4" strokeOpacity="0.18" />
                  <line x1="32" y1="215" x2="448" y2="215" stroke="var(--sketch-outline)" strokeWidth="1.4" strokeOpacity="0.18" />
                  {/* Diagonal sunlit glass sheen */}
                  <polygon
                    points="62,215 112,215 36,680 32,680"
                    fill={theme === 'dark' ? '#8f9eff' : '#fff8e2'}
                    opacity={theme === 'dark' ? '0.045' : '0.13'}
                  />
                </svg>

                {/* Hanging Cel-Shaded Brass Pendant Globe Lantern suspended in window reveal */}
                <svg
                  viewBox="0 0 80 150"
                  className="absolute top-0 right-[34px] w-[54px] h-[102px] opacity-95"
                >
                  <line x1="40" y1="0" x2="40" y2="56" stroke="var(--sketch-outline)" strokeWidth="2.2" />
                  <path d="M26,64 Q40,50 54,64 Z" fill="#8c6745" stroke="var(--sketch-outline)" strokeWidth="2" />
                  <circle
                    cx="40"
                    cy="84"
                    r="22"
                    fill={theme === 'dark' ? '#f5b963' : '#fff4cf'}
                    opacity={theme === 'dark' ? '0.22' : '0.45'}
                  />
                  <circle
                    cx="40"
                    cy="84"
                    r="13"
                    fill={theme === 'dark' ? '#ffd285' : '#fff8de'}
                    stroke="var(--sketch-outline)"
                    strokeWidth="2.2"
                  />
                  <line x1="32" y1="81" x2="36" y2="76" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
                  <path d="M35,97 L45,97 L40,104 Z" fill="#b88b4a" stroke="var(--sketch-outline)" strokeWidth="1.5" />
                </svg>

                {/* Foreground Potted Botanical Silhouette resting on the left corner of the window sill */}
                <svg
                  viewBox="0 0 110 120"
                  className="absolute bottom-[-4px] left-[20px] w-[86px] h-[94px]"
                >
                  <path d="M32,120 L26,84 H84 L78,120 Z" fill="#b86b43" stroke="var(--sketch-outline)" strokeWidth="2.4" />
                  <rect x="22" y="76" width="66" height="10" rx="2" fill="#c97d52" stroke="var(--sketch-outline)" strokeWidth="2.2" />
                  <path d="M55,76 Q44,50 28,44 Q42,40 52,58 Z" fill="#4f7d68" stroke="var(--sketch-outline)" strokeWidth="2" />
                  <path d="M55,76 Q50,36 48,18 Q62,34 58,64 Z" fill="#2d7d76" stroke="var(--sketch-outline)" strokeWidth="2" />
                  <path d="M55,76 Q68,46 84,38 Q72,56 60,72 Z" fill="#5b8a72" stroke="var(--sketch-outline)" strokeWidth="2" />
                  <path d="M52,66 Q34,30 20,26 Q38,24 52,48 Z" fill="#63967d" stroke="var(--sketch-outline)" strokeWidth="2" />
                  <path d="M58,64 Q76,28 92,24 Q74,38 60,56 Z" fill="#3a6b59" stroke="var(--sketch-outline)" strokeWidth="2" />
                </svg>
              </div>
            ) : null}

            {/* Interactive Room Wall — spans flush from window reveal edge to right edge (or 100vw when focused) */}
            <section
              aria-label={`${currentDistrict.label} room`}
              data-spatial-presentation={presentation}
              data-masterplan-district={currentMasterplanDistrict}
              data-bay-placement={spatialTheme.panelPlacement}
              className={
                isFocused
                  ? 'fixed z-20 inset-x-0 top-[64px] bottom-[30px] flex flex-col overflow-hidden text-ink sketch-paper-bg transition-[inset,background-color] duration-300 motion-reduce:transition-none'
                  : 'fixed z-20 inset-x-0 top-[64px] bottom-[30px] lg:left-[38vw] lg:right-0 flex flex-col overflow-hidden text-ink sketch-paper-bg transition-[inset,width,background-color] duration-300 motion-reduce:transition-none'
              }
              style={stageSurfaceStyle}
            >
              <ArchitecturalRoomStage
                districtId={currentMasterplanDistrict}
                bayLabel={spatialTheme.bayLabel}
                currentRoom={currentRoom}
                panelAccent={panelAccent}
                economyLabel={economyLabel}
                isFocused={isFocused}
                onExploreCity={() => setWorkspaceMode('explore')}
                noticeBanner={noticeBanner}
                scrollRef={panelScrollRef}
                footer={<SiteFooter />}
              >
                {children}
              </ArchitecturalRoomStage>
            </section>

            {/* Continuous Grounded Limestone Window Sill & Timber Baseboard Threshold (full 100vw) */}
            <div
              className="fixed inset-x-0 bottom-0 z-30 h-[30px] border-t-2 border-[var(--sketch-outline)]/55 flex items-center justify-between px-4 lg:px-6 text-[10px] font-mono"
              style={{
                background:
                  theme === 'dark'
                    ? 'linear-gradient(180deg, #2b263d 0%, #191627 100%)'
                    : 'linear-gradient(180deg, #dfd0b5 0%, #c6b08c 100%)',
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[var(--sketch-outline)]/60 shrink-0" aria-hidden="true" />
                <span className="truncate font-semibold uppercase tracking-[0.12em] text-ink">
                  {spatialTheme.bayLabel}
                </span>
                <span className="hidden sm:inline text-ink-muted truncate uppercase tracking-[0.08em]">
                  · {currentRoom.buildingName} · {currentRoom.floorLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setWorkspaceMode('explore')}
                className="shrink-0 font-semibold uppercase tracking-[0.1em] text-ink hover:text-accent cursor-pointer transition-colors"
              >
                Step outside to plaza →
              </button>
            </div>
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
