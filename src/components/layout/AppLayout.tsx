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
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Info, UserPlus, X } from 'lucide-react';
import { UnifiedTopBar } from '../world/UnifiedTopBar';
import { OfflineIndicator } from '../pwa/OfflineIndicator';
import { SpatialWorldOverlay } from '../world/SpatialWorldOverlay';
import { ArchitecturalRoomStage } from '../world/ArchitecturalRoomStage';
import { SpatialLiteWorldMap } from '../world/SpatialLiteWorldMap';
import { NocturneCollaborationPanel } from '../world/NocturneCollaborationPanel';
import {
  SpatialCameraPresetBar,
  SpatialHudPortal,
  SpatialHudSurfaceBar,
  SpatialHudSurfaceProvider,
  useSpatialHudSurfaceRegistry,
} from '../world/SpatialHudSurface';
import {
  getSpatialHudSurfaceForRoom,
  shouldMountWallHud,
} from '../../lib/spatialHudSurface';
import { WorldProvider, useWorld } from '../../app/WorldContext';
import { useSpatial } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { usePersonalization } from '../../app/PersonalizationContext';
import { useRealtime } from '../../app/RealtimeContext';
import { apiRequest } from '../../services/api';
import { getDistrictById } from '../../lib/spatialWorld';
import {
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  type SpatialTransitionSnapshot,
} from '../../lib/nocturneEvents';
import { getEndpointRoomByRoomId } from '../../lib/nocturneEndpointRegistry';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import { mapTransitionKindToLegacyEventType } from '../../lib/spatialLocation';
import { formatEconomyBoundaryLabel } from '../../lib/spatialInteractionRegistry';
import {
  DISTRICT_SPATIAL_THEMES,
  getTransitionTypeLabel,
  resolveSurfacePresentation,
} from '../../lib/spatialTransitionManager';
import { useNocturneScrollChoreography } from '../motion/NocturneScrollChoreography';

const SpatialWorldCanvas = lazy(() => import('../world/SpatialWorldCanvas'));

class WorldErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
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

/**
 * UNIFIED SINGLE-WORLD SHELL.
 *
 * One minimal persistent top bar (`UnifiedTopBar`, 44px) containing strictly:
 *   - One inline global search field
 *   - Current location & location switcher
 *   - A few essential shortcuts
 *
 * Below it (top-[44px] inset-x-0 bottom-0), the WORLD occupies 100% of the viewport:
 *   - `/` (Central Nexus) shows the full unobstructed world with live building navigation.
 *   - `/projects/:slug` opens the full 3D Project Sanctuary.
 *   - Every other location opens directly as its full-bleed 100vw architectural interior room.
 *
 * Zero 38%/62% website-vs-world split, zero fake ceiling/sill bars, zero legacy SiteFooter.
 */
function SpatialWorldShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { theme } = useTheme();
  const { recordWorkspaceRoute } = usePersonalization();
  const { joinRoom, pendingInvite, dismissInvite } = useRealtime();
  const {
    location: spatialLocation,
    transitionState,
    activeDistrict,
    viewMode,
    workspaceMode,
    enterFocusedWorkspace,
    exitFocusedWorkspace,
    toggleFocusedWorkspace,
    hudHidden,
    isProjectSanctuary,
    worldFallback,
  } = useWorld();
  const { capabilities } = useSpatial();
  const panelScrollRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedDistrictRef = useRef<MasterplanDistrictId | null>(null);
  const lastRoomTravelAtRef = useRef<number>(0);

  const [notice, setNotice] = useState<ActiveNotice | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [wallReadMode, setWallReadMode] = useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 768,
  );
  const { getSurfaceElement, registryVersion } = useSpatialHudSurfaceRegistry();

  useEffect(() => {
    const onResize = () => {
      setIsNarrowViewport(window.innerWidth < 768);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const focusMode =
    workspaceMode === 'focused' && activeDistrict !== 'home' && viewMode === 'district';

  useNocturneScrollChoreography(panelScrollRef, `${spatialLocation.routeKey}:${workspaceMode}`);

  const isHomeHub = spatialLocation.isHome && activeDistrict === 'home';
  const currentDistrict = getDistrictById(activeDistrict);
  const currentMasterplanDistrict = spatialLocation.districtId;
  const currentRoom = spatialLocation.room;
  const spatialTheme = DISTRICT_SPATIAL_THEMES[currentMasterplanDistrict];
  const economyLabel = formatEconomyBoundaryLabel(spatialLocation.economyBoundary);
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
    const onSpatialNavigate = (e: Event) => {
      const rawRoute = (e as CustomEvent<string>).detail;
      if (typeof rawRoute !== 'string' || !rawRoute.startsWith('/') || rawRoute.startsWith('//')) return;
      navigate(rawRoute);
    };
    const onOpenPeople = () => {
      setPeopleOpen(true);
    };
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener('nocturne:navigate', onSpatialNavigate);
    window.addEventListener('nocturne:open-people', onOpenPeople);
    return () => {
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener('nocturne:navigate', onSpatialNavigate);
      window.removeEventListener('nocturne:open-people', onOpenPeople);
    };
  }, [navigate]);

  // Keep Phase 5 workspace restore & Phase 6 live room presence synced to the canonical spatial location
  useEffect(() => {
    recordWorkspaceRoute(spatialLocation.routeKey, spatialLocation.roomId);
    const scope =
      spatialLocation.isProjectSanctuary && spatialLocation.projectSlug
        ? `project:${spatialLocation.projectSlug}`
        : `public:${spatialLocation.roomId}`;
    joinRoom(scope, spatialLocation.districtId, spatialLocation.roomId);
  }, [
    spatialLocation.routeKey,
    spatialLocation.roomId,
    spatialLocation.districtId,
    spatialLocation.isProjectSanctuary,
    spatialLocation.projectSlug,
    recordWorkspaceRoute,
    joinRoom,
  ]);

  useEffect(() => {
    if (panelScrollRef.current) {
      panelScrollRef.current.scrollTop = 0;
    }
    const targetDistrict = spatialLocation.districtId;
    const isInitialLoad = lastSyncedDistrictRef.current === null;

    if (transitionState.active && !capabilities.reducedMotion) {
      window.dispatchEvent(
        new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
          detail: {
            type: mapTransitionKindToLegacyEventType(transitionState.kind),
            phase: transitionState.phase,
            label: transitionState.label,
            toDistrictId: transitionState.toDistrictId,
            progress: transitionState.progress,
          },
        }),
      );
    }

    if (lastSyncedDistrictRef.current === targetDistrict) return;
    if (performance.now() - lastRoomTravelAtRef.current < 1200) {
      lastSyncedDistrictRef.current = targetDistrict;
      return;
    }
    lastSyncedDistrictRef.current = targetDistrict;
    if (isInitialLoad && targetDistrict === 'central-nexus') return;
    const wallSurfaceTarget = getSpatialHudSurfaceForRoom(spatialLocation.roomId);
    const timer = window.setTimeout(
      () => {
        if (performance.now() - lastRoomTravelAtRef.current < 1200) return;
        if (wallSurfaceTarget) {
          window.dispatchEvent(
            new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
              detail: { roomId: wallSurfaceTarget.roomId, preserveWorkspace: true },
            }),
          );
        } else {
          window.dispatchEvent(
            new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
              detail: { districtId: targetDistrict },
            }),
          );
        }
      },
      isInitialLoad ? 220 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [spatialLocation.districtId, spatialLocation.roomId, spatialLocation.routeKey, transitionState, capabilities.reducedMotion]);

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

  const wallSurfaceSpec = getSpatialHudSurfaceForRoom(currentRoom.roomId);
  const canMountOnWall = Boolean(wallSurfaceSpec && !worldFallback && !isNarrowViewport);
  const wantsWallHud = shouldMountWallHud({
    roomId: currentRoom.roomId,
    worldFallback,
    isNarrowViewport,
    readMode: wallReadMode,
  });
  const wallHostElement = useMemo(() => {
    void registryVersion;
    return wallSurfaceSpec ? getSurfaceElement(wallSurfaceSpec.id) : null;
  }, [getSurfaceElement, registryVersion, wallSurfaceSpec]);

  const showWallHud =
    !isHomeHub &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden &&
    wantsWallHud &&
    wallSurfaceSpec !== null;

  const showRoomStage =
    !isHomeHub &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden &&
    !showWallHud;
  const showNotice = !spatialLocation.isAdmin && !hudHidden && Boolean(notice && notice.id !== dismissedId);
  const panelAccent =
    spatialTheme.accentHex ||
    (theme === 'dark' ? currentDistrict.accentCss : currentDistrict.accentCssLight);

  const noticeBanner =
    showNotice && notice ? (
      <div
        role="status"
        className="border-b border-line px-4 sm:px-8 py-2 text-xs text-ink shrink-0"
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
            className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink shrink-0 cursor-pointer"
            aria-label="Dismiss platform notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    ) : null;

  // Admin now operates inside the unified spatial world shell (Operations Control Deck, L3 Central Nexus)

  return (
    <FocusModeContext.Provider value={focusValue}>
      <div
        className="relative min-h-screen w-full overflow-hidden bg-canvas text-ink"
        data-workspace-mode={workspaceMode}
        data-district={activeDistrict}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-3 focus:py-1.5 focus:bg-accent-solid focus:text-white focus:text-xs focus:font-bold"
        >
          Skip to main content
        </a>

        {/* ONE PERSISTENT WORLD (fills 100% of the screen below the 44px global bar) */}
        <div className="fixed inset-x-0 top-[44px] bottom-0 z-0">
          <WorldErrorBoundary fallback={<SpatialLiteWorldMap />}>
            <Suspense fallback={<SpatialLiteWorldMap />}>
              <SpatialWorldCanvas />
            </Suspense>
          </WorldErrorBoundary>
        </div>

        {/* Minimal Global Top Bar — The ONLY persistent global utility layer */}
        <UnifiedTopBar />
        {transitionState.active && !capabilities.reducedMotion ? (
          <div
            aria-hidden="true"
            data-testid="spatial-transition-indicator"
            className="pointer-events-none fixed inset-x-0 top-[44px] z-50"
          >
            <div className="h-[2px] w-full bg-transparent overflow-hidden">
              <div
                className="h-full transition-none"
                style={{
                  width: `${Math.max(8, Math.round(transitionState.progress * 100))}%`,
                  backgroundColor: panelAccent,
                }}
              />
            </div>
            <div className="px-3 py-0.5 text-right">
              <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] bg-canvas/85 px-1.5 py-0.5 text-ink-muted">
                {getTransitionTypeLabel(mapTransitionKindToLegacyEventType(transitionState.kind))} · {transitionState.label}
              </span>
            </div>
          </div>
        ) : null}
        <OfflineIndicator />

        {pendingInvite ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="room-invite-banner"
            className="fixed top-[54px] right-4 z-50 max-w-[340px] bg-canvas border-2 border-[var(--sketch-outline)]/45 px-3.5 py-2.5 flex items-start gap-3 text-ink shadow-lg"
          >
            <UserPlus className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold truncate">
                {pendingInvite.fromDisplayName} invited you
              </p>
              <p className="text-[11px] text-ink-muted truncate">{pendingInvite.roomLabel}</p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const targetRoute = pendingInvite.route;
                    dismissInvite();
                    if (targetRoute.startsWith('/') && !targetRoute.startsWith('//')) {
                      navigate(targetRoute);
                    }
                  }}
                  className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11px] font-semibold cursor-pointer"
                >
                  Join room
                </button>
                <button
                  type="button"
                  onClick={dismissInvite}
                  className="h-7 px-2 text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Diegetic 3D world interactions (building picker, proximity interact, elevator, transit) */}
        <SpatialWorldOverlay />

        <NocturneCollaborationPanel
          open={peopleOpen}
          onClose={() => setPeopleOpen(false)}
          roomLabel={spatialLocation.roomName}
          currentRoute={spatialLocation.routeKey}
        />

        {/* Central Nexus Arrival Courtyard (/) — Pure world, zero floating card box */}
        {isHomeHub && !hudHidden ? (
          <main
            id="main-content"
            tabIndex={-1}
            className="pointer-events-none fixed inset-x-0 top-[44px] bottom-0 z-20 focus:outline-none"
          >
            {children}
          </main>
        ) : null}

        {/* Interactive 3D Project Sanctuary (/projects/:slug) */}
        {isProjectSanctuary && viewMode === 'district' ? (
          <main
            id="main-content"
            tabIndex={-1}
            className="pointer-events-none fixed inset-x-0 top-[44px] bottom-0 z-20 focus:outline-none"
          >
            {children}
          </main>
        ) : null}

        {/* Live 3D Wall-Mounted Spatial HUD Surface (single React route instance via Portal) */}
        {showWallHud && wallSurfaceSpec ? (
          wallHostElement ? (
            <SpatialHudPortal
              spec={wallSurfaceSpec}
              roomLabel={currentRoom.roomName}
              floorLabel={currentRoom.floorLabel}
              bayLabel={spatialTheme.bayLabel}
              economyLabel={economyLabel}
              noticeBanner={noticeBanner}
              scrollRef={panelScrollRef}
            >
              {children}
            </SpatialHudPortal>
          ) : (
            <div
              role="status"
              className="pointer-events-none fixed inset-x-0 top-[44px] bottom-0 z-10 flex items-center justify-center"
            >
              <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] bg-canvas/85 border border-[var(--sketch-outline)]/30 px-3 py-1.5 text-ink-muted">
                Mounting {currentRoom.roomName} wall display…
              </span>
            </div>
          )
        ) : null}

        {/* Minimal hairline controls for wall-mounted rooms (Reset view / Read flat) */}
        {wallSurfaceSpec && !isHomeHub && !isProjectSanctuary && viewMode === 'district' && workspaceMode !== 'explore' && !hudHidden ? (
          <SpatialHudSurfaceBar
            surfaceId={wallSurfaceSpec.id}
            readMode={wallReadMode}
            onToggleReadMode={() => setWallReadMode((v) => !v)}
            canMountOnWall={canMountOnWall}
          />
        ) : null}

        {/* Minimal hairline room-camera preset bar (Wide · Entry · HUD · Desk · Detail · Return · Exit) */}
        {!hudHidden && !wallReadMode ? (
          <SpatialCameraPresetBar hasWallControls={Boolean(wallSurfaceSpec && canMountOnWall)} />
        ) : null}

        {/* Full-Bleed 100vw Architectural Interior Room for every other building location */}
        {showRoomStage ? (
          <section
            aria-label={`${currentDistrict.label} environment`}
            data-spatial-presentation={presentation}
            data-masterplan-district={currentMasterplanDistrict}
            className="fixed z-20 inset-x-0 top-[44px] bottom-0 flex flex-col overflow-hidden text-ink"
          >
            <ArchitecturalRoomStage
              districtId={currentMasterplanDistrict}
              bayLabel={spatialTheme.bayLabel}
              currentRoom={currentRoom}
              panelAccent={panelAccent}
              economyLabel={economyLabel}
              noticeBanner={noticeBanner}
              scrollRef={panelScrollRef}
            >
              {children}
            </ArchitecturalRoomStage>
          </section>
        ) : null}
      </div>
    </FocusModeContext.Provider>
  );
}

export function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SpatialHudSurfaceProvider>
      <WorldProvider>
        <SpatialWorldShell>{children}</SpatialWorldShell>
      </WorldProvider>
    </SpatialHudSurfaceProvider>
  );
}
