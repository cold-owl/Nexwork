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
import { AlertTriangle, ArrowLeft, Info, Maximize2, Minimize2, X } from 'lucide-react';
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
  const {
    activeDistrict,
    viewMode,
    workspaceMode,
    setWorkspaceMode,
    enterFocusedWorkspace,
    exitFocusedWorkspace,
    toggleFocusedWorkspace,
    hudHidden,
    previousContext,
    returnToPreviousContext,
    activeProjectTelemetry,
    isProjectSanctuary,
  } = useWorld();
  const labelRefs = useRef<Partial<Record<WorldDistrictId, HTMLButtonElement | null>>>({});
  const panelScrollRef = useRef<HTMLDivElement | null>(null);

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

  // Feathered edge scrim keeping the left 60% viewport open to the illuminated 3D monument on desktop
  const destinationScrim =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(22,22,42,0) 48%, rgba(22,20,38,0.62) 72%, rgba(18,16,32,0.9) 100%)'
      : 'linear-gradient(90deg, rgba(243,241,247,0) 48%, rgba(243,241,247,0.64) 72%, rgba(243,241,247,0.92) 100%)';

  const focusedBackdrop =
    theme === 'dark'
      ? 'radial-gradient(ellipse 92% 78% at 50% 48%, rgba(22,20,38,0.92) 0%, rgba(18,16,32,0.84) 72%, rgba(16,14,28,0.72) 100%)'
      : 'radial-gradient(ellipse 92% 78% at 50% 48%, rgba(243,241,247,0.95) 0%, rgba(243,241,247,0.88) 72%, rgba(243,241,247,0.8) 100%)';

  const stageSurfaceStyle =
    theme === 'dark'
      ? isFocused
        ? { backgroundColor: 'rgba(20, 18, 34, 0.94)' }
        : { backgroundColor: 'rgba(18, 16, 32, 0.9)' }
      : isFocused
        ? { backgroundColor: 'rgba(246, 244, 250, 0.97)' }
        : { backgroundColor: 'rgba(244, 241, 249, 0.93)' };

  const activeTelemetryLabel = activeProjectTelemetry
    ? [
        activeProjectTelemetry.maturityLevel,
        activeProjectTelemetry.tasksTotal > 0
          ? `${activeProjectTelemetry.tasksCompleted}/${activeProjectTelemetry.tasksTotal} tasks`
          : '0 tasks',
        `${activeProjectTelemetry.membersCount} ${activeProjectTelemetry.membersCount === 1 ? 'member' : 'members'}`,
      ].join(' · ')
    : null;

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

        {/* Minimal Floating Spatial HUD — adapts smoothly per mode */}
        {!isAdminShell ? <SpatialWorldHud labelRefs={labelRefs} /> : null}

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

        {/* All Other Routes — Unified Full-Width Spatial Stage or Full-Viewport Focused Workspace */}
        {showStage ? (
          <>
            {/* Mobile vertical horizon scrim */}
            {!isFocused ? (
              <div
                aria-hidden="true"
                className="pointer-events-none fixed inset-0 z-10 lg:hidden transition-opacity duration-300"
                style={{
                  background:
                    theme === 'dark'
                      ? 'linear-gradient(180deg, rgba(22,22,42,0) 0%, rgba(22,20,38,0.18) 26%, rgba(18,16,32,0.84) 36%, rgba(18,16,32,0.96) 100%)'
                      : 'linear-gradient(180deg, rgba(243,241,247,0) 0%, rgba(243,241,247,0.2) 26%, rgba(243,241,247,0.86) 36%, rgba(243,241,247,0.98) 100%)',
                }}
              />
            ) : null}
            {/* Desktop feathered right-edge scrim (leaves left 60% wide open to illuminated 3D monument) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none fixed inset-0 z-10 transition-opacity duration-300 ${
                isFocused ? 'block' : 'hidden lg:block'
              }`}
              style={{ background: isFocused ? focusedBackdrop : destinationScrim }}
            />

            <section
              aria-label={`${currentDistrict.label} ${isFocused ? 'focused workspace' : 'spatial wing'}`}
              className={
                isFocused
                  ? 'fixed z-20 inset-x-2 sm:inset-x-4 lg:inset-x-6 top-[46px] bottom-[8px] flex flex-col overflow-hidden text-ink border-t border-line/60 transition-[inset,background-color] duration-300 motion-reduce:transition-none'
                  : 'fixed z-20 inset-x-0 top-[34vh] bottom-[44px] lg:top-[52px] lg:bottom-[46px] lg:left-auto lg:right-5 lg:w-[min(480px,41vw)] flex flex-col overflow-hidden text-ink border-t border-line/70 lg:border-l lg:border-line/70 transition-[inset,width,background-color] duration-300 motion-reduce:transition-none'
              }
              style={stageSurfaceStyle}
            >
              {/* Single hairline spatial datum header — zero card frame, zero pulsing dots */}
              <div className="relative min-h-[42px] px-4 sm:px-6 lg:px-8 border-b border-line/80 flex items-center justify-between gap-3 shrink-0">
                <span
                  aria-hidden="true"
                  className="absolute top-0 inset-x-0 h-px pointer-events-none"
                  style={{
                    background:
                      theme === 'dark'
                        ? 'linear-gradient(90deg, rgba(168,85,247,0) 0%, rgba(216,210,226,0.16) 24%, rgba(168,85,247,0.34) 50%, rgba(216,210,226,0.16) 76%, rgba(168,85,247,0) 100%)'
                        : 'linear-gradient(90deg, rgba(109,40,217,0) 0%, rgba(22,13,37,0.12) 24%, rgba(109,40,217,0.28) 50%, rgba(22,13,37,0.12) 76%, rgba(109,40,217,0) 100%)',
                  }}
                />
                <span
                  aria-hidden="true"
                  className="absolute bottom-[-1px] left-4 sm:left-6 lg:left-8 w-28 h-[1.5px] transition-colors duration-300"
                  style={{
                    background: `linear-gradient(90deg, ${panelAccent} 0%, transparent 100%)`,
                  }}
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  {previousContext ? (
                    <button
                      type="button"
                      onClick={returnToPreviousContext}
                      className="h-7 px-1.5 -ml-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer shrink-0"
                      aria-label={`Return to ${previousContext.label}`}
                    >
                      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">{previousContext.label}</span>
                    </button>
                  ) : null}
                  {previousContext ? (
                    <span className="text-ink-muted/50 text-xs select-none" aria-hidden="true">/</span>
                  ) : null}
                  <span className="font-display text-[13px] font-semibold tracking-[-0.02em] text-ink truncate">
                    {activeProjectTelemetry ? activeProjectTelemetry.name : currentDistrict.label}
                  </span>
                  {activeTelemetryLabel ? (
                    <span className="hidden md:inline font-mono text-[11px] text-ink-muted truncate tabular-nums">
                      {activeTelemetryLabel}
                    </span>
                  ) : (
                    <span className="hidden md:inline text-[11.5px] text-ink-muted truncate">
                      {currentDistrict.purpose}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                  <div
                    role="group"
                    aria-label="Spatial workspace mode"
                    className="flex items-center gap-1 text-[11.5px] font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => setWorkspaceMode('explore')}
                      className="h-7 px-2 text-ink-muted hover:text-ink transition-colors cursor-pointer"
                      aria-label="Switch to Explore 3D mode"
                    >
                      Explore
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkspaceMode('destination')}
                      aria-pressed={!isFocused}
                      className={`relative h-7 px-2 transition-colors cursor-pointer ${
                        !isFocused ? 'text-ink font-semibold' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      Stage
                      {!isFocused ? (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-0 inset-x-2 h-[1.5px]"
                          style={{ backgroundColor: panelAccent }}
                        />
                      ) : null}
                    </button>
                    <button
                      type="button"
                      onClick={toggleFocusedWorkspace}
                      aria-pressed={isFocused}
                      className={`relative h-7 px-2 inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        isFocused ? 'text-ink font-semibold' : 'text-ink-muted hover:text-ink'
                      }`}
                      title={isFocused ? 'Return to spatial stage (F)' : 'Expand to focused workspace (F)'}
                    >
                      {isFocused ? (
                        <Minimize2 className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>Focus</span>
                      {isFocused ? (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-0 inset-x-2 h-[1.5px]"
                          style={{ backgroundColor: panelAccent }}
                        />
                      ) : null}
                    </button>
                  </div>
                </div>
              </div>

              {noticeBanner}

              {/* Scrollable Real Application Route Content */}
              <div ref={panelScrollRef} className="flex-1 overflow-y-auto overscroll-contain min-w-0 no-scrollbar">
                <main id="main-content" tabIndex={-1} className="focus:outline-none min-w-0">
                  {children}
                </main>
                {!isFocused ? <SiteFooter /> : null}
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
