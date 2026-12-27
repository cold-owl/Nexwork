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
import { UnifiedTopBar } from '../world/UnifiedTopBar';
import { OfflineIndicator } from '../pwa/OfflineIndicator';
import { SpatialWorldOverlay } from '../world/SpatialWorldOverlay';
import { ArchitecturalRoomStage } from '../world/ArchitecturalRoomStage';
import { SpatialLiteWorldMap } from '../world/SpatialLiteWorldMap';
import { WorldProvider, useWorld } from '../../app/WorldContext';
import { useSpatial } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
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
  const { theme } = useTheme();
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
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    return () => window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
  }, []);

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
    const timer = window.setTimeout(
      () => {
        if (performance.now() - lastRoomTravelAtRef.current < 1200) return;
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: { districtId: targetDistrict },
          }),
        );
      },
      isInitialLoad ? 220 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [spatialLocation.districtId, spatialLocation.routeKey, transitionState, capabilities.reducedMotion]);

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

  const showRoomStage =
    !isHomeHub &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden;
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
        <OfflineIndicator />

        {/* Diegetic 3D world interactions (building picker, proximity interact, elevator, transit) */}
        <SpatialWorldOverlay />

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

        {/* Full-Bleed 100vw Architectural Interior Room for every building location */}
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
    <WorldProvider>
      <SpatialWorldShell>{children}</SpatialWorldShell>
    </WorldProvider>
  );
}
