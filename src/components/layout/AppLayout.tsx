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
import { AlertTriangle, Eye, Info, UserPlus, X } from 'lucide-react';
import { UnifiedTopBar } from '../world/UnifiedTopBar';
import { OfflineIndicator } from '../pwa/OfflineIndicator';
import { SpatialLiteWorldMap } from '../world/SpatialLiteWorldMap';


import { SPATIAL_OVERLAY_Z } from '../../lib/spatialOverlayLayout';
import {
  portalTransitionController,
  type PortalTransitionSnapshot,
} from '../../lib/portalTransitionController';
import { bindPortalAndDisplayControllers } from '../../lib/portalTransitionCoordinator';
import { worldDisplayController } from '../../lib/worldDisplayController';
import { useRouteReadiness } from '../../app/RouteReadinessContext';
import {
  getActivePresentationSlot,
  resolveAdaptiveWorkspaceLayout,
  resolveWorkspaceIdentity,
  resolveWorkspaceSource,
} from '../../lib/adaptiveWorkspace';
import { useAdaptiveViewport } from '../../hooks/useAdaptiveViewport';
import { useWorldAvailability } from '../../hooks/useWorldAvailability';
import { useAuthUser } from '../../app/AuthContext';
import { WorldProvider, useWorldShell, useWorldTransition } from '../../app/WorldContext';
import { useSpatialCapabilities } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { usePersonalizationShell } from '../../app/PersonalizationContext';
import { useRealtimeShell } from '../../app/RealtimeContext';
import { apiRequest } from '../../services/api';
import { getDistrictById } from '../../lib/spatialWorld';
import {
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_OPEN_COLLAB_EVENT,
  NOCTURNE_OPEN_CUSTOMIZATION_EVENT,
  NOCTURNE_OPEN_HIRING_HALL_EVENT,
  NOCTURNE_OPEN_SQUAD_STATION_EVENT,
  NOCTURNE_OPEN_THEATRE_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  type NocturneOrientationSnapshot,
  type OpenCollabEventDetail,
  type OpenCustomizationEventDetail,
  type OpenHiringHallEventDetail,
  type OpenSquadStationEventDetail,
  type OpenTheatreEventDetail,
  type SpatialInteractionStateSnapshot,
  type SpatialTransitionSnapshot,
} from '../../lib/nocturneEvents';
import { getSquadStationSpaceByRoomId, type SquadStationTab } from '../../lib/squadStation';
import { getHiringHallSpaceByRoomId, type HiringHallTab } from '../../lib/hiringHall';
import {
  COMMUNITY_THEATRE_ROOM_ID,
  type CommunityTheatreTab,
} from '../../lib/communityTheatre';
import {
  getConcreteNavigationRoute,
  getEndpointRoomByRoomId,
} from '../../lib/nocturneEndpointRegistry';
import {
  buildRouteSyncAction,
  resolveCanonicalDestination,
  type CanonicalDestination,
} from '../../lib/destinationResolver';
import { normalizeRouteKey } from '../../lib/spatialHistory';
import { mapTransitionKindToLegacyEventType } from '../../lib/spatialLocation';
import { formatEconomyBoundaryLabel } from '../../lib/spatialInteractionRegistry';
import {
  DISTRICT_SPATIAL_THEMES,
  getTransitionTypeLabel,
  resolveSurfacePresentation,
} from '../../lib/spatialTransitionManager';
import { useNocturneScrollChoreography } from '../motion/NocturneScrollChoreography';

const SpatialWorldCanvas = lazy(() => import('../world/SpatialWorldCanvas'));
const CustomizationPanel = lazy(() =>
  import('../world/CustomizationPanel').then((module) => ({ default: module.CustomizationPanel })),
);
const SpatialWorldOverlay = lazy(() =>
  import('../world/SpatialWorldOverlay').then((module) => ({ default: module.SpatialWorldOverlay })),
);
const loadArchitecturalRoomStage = () =>
  import('../world/ArchitecturalRoomStage').then((module) => ({ default: module.ArchitecturalRoomStage }));
const loadAdaptiveWorkspaceHost = () =>
  import('../world/AdaptiveWorkspaceHost').then((module) => ({ default: module.AdaptiveWorkspaceHost }));
const loadPortalTransitionLayer = () =>
  import('../world/PortalTransitionLayer').then((module) => ({ default: module.PortalTransitionLayer }));

const ArchitecturalRoomStage = lazy(() => loadArchitecturalRoomStage());
const AdaptiveWorkspaceHost = lazy(() => loadAdaptiveWorkspaceHost());
const NocturneCollaborationPanel = lazy(() =>
  import('../world/NocturneCollaborationPanel').then((module) => ({ default: module.NocturneCollaborationPanel })),
);
const SquadStationPanel = lazy(() => import('../world/SquadStationPanel'));
const HiringHallPanel = lazy(() => import('../world/HiringHallPanel'));
const CommunityTheatrePanel = lazy(() => import('../world/CommunityTheatrePanel'));
const UniversalRoomHud = lazy(() =>
  import('../world/UniversalRoomHud').then((module) => ({ default: module.UniversalRoomHud })),
);
const HomeFirstVisitGuide = lazy(() =>
  import('../world/HomeFirstVisitGuide').then((module) => ({ default: module.HomeFirstVisitGuide })),
);
const PortalTransitionLayer = lazy(() => loadPortalTransitionLayer());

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

function TransitionProgressChrome({
  visible,
  reducedMotion,
  panelAccent,
}: {
  visible: boolean;
  reducedMotion: boolean;
  panelAccent: string;
}) {
  const transitionState = useWorldTransition();

  useEffect(() => {
    if (!transitionState.active || reducedMotion) return;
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
  }, [transitionState, reducedMotion]);

  if (!visible || !transitionState.active || reducedMotion) return null;
  return (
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
  );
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
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { theme } = useTheme();
  const { recordWorkspaceRoute } = usePersonalizationShell();
  const { setActiveProjectScope, pendingInvite, dismissInvite } = useRealtimeShell();
  const {
    location: spatialLocation,
    navigationIntent,
    beginWorldTravel,
    beginPortalNavigation,
    completePortalOpen,
    cancelPortalToWorld,
    beginInAppNavigation,
    activeDistrict,
    viewMode,
    workspaceMode,
    enterFocusedWorkspace,
    exitFocusedWorkspace,
    toggleFocusedWorkspace,
    experienceMode,
    enterWorld,
    openWork,
    hudHidden,
    setHudHidden,
    isProjectSanctuary,
    worldReady,
    worldFallback,
    worldLifecycle,
  } = useWorldShell();
  const user = useAuthUser();
  const capabilities = useSpatialCapabilities();
  const { readiness } = useRouteReadiness();
  const panelScrollRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedDestinationRef = useRef<CanonicalDestination | null>(null);
  const lastPhysicalRoomIdRef = useRef<string | null>(null);
  const lastPhysicalDistrictIdRef = useRef<string | null>(null);
  const pendingInitialCameraRoomRef = useRef<string | null>(null);
  const navigationIntentRef = useRef(navigationIntent);
  navigationIntentRef.current = navigationIntent;
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const destination = useMemo(
    () => resolveCanonicalDestination(pathname, search),
    [pathname, search],
  );

  const adaptiveViewport = useAdaptiveViewport();
  const worldAvailability = useWorldAvailability();
  const full3DEligible = worldAvailability.full3DEligible;
  const physicalWorldEligible = worldAvailability.physicalWorldEligible;
  const worldEligible = full3DEligible;
  const [notice, setNotice] = useState<ActiveNotice | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [collabTab, setCollabTab] = useState<'room' | 'people' | 'me' | undefined>(undefined);
  const [collabPrefill, setCollabPrefill] = useState<string | null>(null);
  const [collabNotice, setCollabNotice] = useState<string | null>(null);
  const [collabSelectedUserId, setCollabSelectedUserId] = useState<string | null>(null);
  const [collabSelectedUsername, setCollabSelectedUsername] = useState<string | null>(null);
  const [squadStationOpen, setSquadStationOpen] = useState(false);
  const [squadStationTab, setSquadStationTab] = useState<SquadStationTab | undefined>(undefined);
  const [squadStationNotice, setSquadStationNotice] = useState<string | null>(null);
  const [hiringHallOpen, setHiringHallOpen] = useState(false);
  const [hiringHallTab, setHiringHallTab] = useState<HiringHallTab | undefined>(undefined);
  const [hiringHallNotice, setHiringHallNotice] = useState<string | null>(null);
  const [theatreOpen, setTheatreOpen] = useState(false);
  const [theatreTab, setTheatreTab] = useState<CommunityTheatreTab | undefined>(undefined);
  const [theatreEventId, setTheatreEventId] = useState<string | null>(null);
  const [theatreNotice, setTheatreNotice] = useState<string | null>(null);
  const [playerPos, setPlayerPos] = useState<{ x: number; y: number; z: number } | null>(null);
  const [portalSnap, setPortalSnap] = useState<PortalTransitionSnapshot>(() =>
    portalTransitionController.getSnapshot(),
  );
  const customizationRequestSequenceRef = useRef(0);
  const [customizationRequest, setCustomizationRequest] = useState<{
    sequence: number;
    detail?: OpenCustomizationEventDetail;
  } | null>(null);

  useEffect(() => {
    const onOpenCustomization = (event: Event) => {
      customizationRequestSequenceRef.current += 1;
      setCustomizationRequest({
        sequence: customizationRequestSequenceRef.current,
        detail: (event as CustomEvent<OpenCustomizationEventDetail | undefined>).detail,
      });
    };
    window.addEventListener(NOCTURNE_OPEN_CUSTOMIZATION_EVENT, onOpenCustomization);
    return () => window.removeEventListener(NOCTURNE_OPEN_CUSTOMIZATION_EVENT, onOpenCustomization);
  }, []);

  // Defer large interaction panels until their first use, then keep them mounted
  // so their local form/search state survives normal close/reopen cycles.
  const [loadedPanels, setLoadedPanels] = useState({
    collaboration: false,
    squadStation: false,
    hiringHall: false,
    theatre: false,
  });

  useEffect(() => {
    if (!peopleOpen && !squadStationOpen && !hiringHallOpen && !theatreOpen) return;
    setLoadedPanels((current) => {
      const next = {
        collaboration: current.collaboration || peopleOpen,
        squadStation: current.squadStation || squadStationOpen,
        hiringHall: current.hiringHall || hiringHallOpen,
        theatre: current.theatre || theatreOpen,
      };
      return next.collaboration === current.collaboration &&
        next.squadStation === current.squadStation &&
        next.hiringHall === current.hiringHall &&
        next.theatre === current.theatre
        ? current
        : next;
    });
  }, [peopleOpen, squadStationOpen, hiringHallOpen, theatreOpen]);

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
      const detail = (e as CustomEvent<{ roomId?: string; preserveWorkspace?: boolean }>).detail;
      if (detail?.preserveWorkspace) return;
      const roomId = detail?.roomId;
      const room = roomId ? getEndpointRoomByRoomId(roomId) : undefined;
      if (room) {
        lastPhysicalRoomIdRef.current = room.roomId;
        lastPhysicalDistrictIdRef.current = null;
      }
    };
    const onMasterplanTravel = (e: Event) => {
      const detail = (e as CustomEvent<{ districtId?: string }>).detail;
      if (detail?.districtId) {
        lastPhysicalDistrictIdRef.current = detail.districtId;
        lastPhysicalRoomIdRef.current = null;
      }
    };
    const onSpatialNavigate = (e: Event) => {
      const rawDetail = (e as CustomEvent<string | { route?: string; intent?: 'world-travel' | 'in-app' }>).detail;
      const rawRoute = typeof rawDetail === 'string' ? rawDetail : rawDetail?.route;
      const requestedIntent = typeof rawDetail === 'string' ? undefined : rawDetail?.intent;
      if (typeof rawRoute !== 'string' || !rawRoute.startsWith('/') || rawRoute.startsWith('//')) return;
      if (requestedIntent === 'world-travel') {
        beginWorldTravel(rawRoute);
      } else {
        beginInAppNavigation(rawRoute);
      }
      navigate(rawRoute);
    };
    const onOpenPeople = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenCollabEventDetail | undefined>).detail;
      if (detail?.tab) setCollabTab(detail.tab);
      if (typeof detail?.prefill === 'string') setCollabPrefill(detail.prefill);
      if (typeof detail?.notice === 'string') setCollabNotice(detail.notice);
      if (typeof detail?.selectedUserId === 'string') {
        setCollabSelectedUserId(detail.selectedUserId);
        setCollabTab('people');
      }
      if (typeof detail?.selectedUsername === 'string') {
        setCollabSelectedUsername(detail.selectedUsername);
      }
      setPeopleOpen(true);
    };
    const onOpenCollab = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenCollabEventDetail>).detail;
      if (detail?.tab) setCollabTab(detail.tab);
      if (typeof detail?.prefill === 'string') setCollabPrefill(detail.prefill);
      if (typeof detail?.notice === 'string') setCollabNotice(detail.notice);
      if (typeof detail?.selectedUserId === 'string') {
        setCollabSelectedUserId(detail.selectedUserId);
        if (!detail.tab) setCollabTab('people');
      }
      if (typeof detail?.selectedUsername === 'string') {
        setCollabSelectedUsername(detail.selectedUsername);
      }
      setPeopleOpen(true);
    };
    const onOpenSquadStation = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenSquadStationEventDetail>).detail;
      if (detail?.tab) setSquadStationTab(detail.tab);
      if (typeof detail?.notice === 'string') setSquadStationNotice(detail.notice);
      setPeopleOpen(false);
      setHiringHallOpen(false);
      setSquadStationOpen(true);
    };
    const onOpenHiringHall = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenHiringHallEventDetail>).detail;
      if (detail?.tab) setHiringHallTab(detail.tab);
      if (typeof detail?.notice === 'string') setHiringHallNotice(detail.notice);
      setPeopleOpen(false);
      setSquadStationOpen(false);
      setTheatreOpen(false);
      setHiringHallOpen(true);
    };
    const onOpenTheatre = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenTheatreEventDetail>).detail;
      if (detail?.tab) setTheatreTab(detail.tab);
      if (typeof detail?.eventId === 'string') setTheatreEventId(detail.eventId);
      if (typeof detail?.notice === 'string') setTheatreNotice(detail.notice);
      setPeopleOpen(false);
      setSquadStationOpen(false);
      setHiringHallOpen(false);
      setTheatreOpen(true);
    };
    window.addEventListener(NOCTURNE_OPEN_COLLAB_EVENT, onOpenCollab);
    window.addEventListener(NOCTURNE_OPEN_SQUAD_STATION_EVENT, onOpenSquadStation);
    window.addEventListener(NOCTURNE_OPEN_HIRING_HALL_EVENT, onOpenHiringHall);
    window.addEventListener(NOCTURNE_OPEN_THEATRE_EVENT, onOpenTheatre);
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
    window.addEventListener('nocturne:navigate', onSpatialNavigate);
    window.addEventListener('nocturne:open-people', onOpenPeople);

    const unsubPortalDisplay = bindPortalAndDisplayControllers(
      portalTransitionController,
      worldDisplayController,
    );
    const unsubPortalState = portalTransitionController.subscribe((s) => {
      setPortalSnap(s);
    });
    const unsubPortalNavigate = portalTransitionController.onNavigate((req) => {
      try {
        if (!req.route.startsWith('/') || req.route.startsWith('//')) {
          portalTransitionController.fail(req.transitionId, 'Invalid portal destination route.');
          return;
        }
        // Keep AdaptiveWorkspaceHost hidden until PortalTransitionController reaches 'open'
        beginPortalNavigation(req.route);
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if (normalizeRouteKey(currentUrl) !== normalizeRouteKey(req.route)) {
          navigate(req.route);
        }
      } catch (err) {
        portalTransitionController.fail(
          req.transitionId,
          err instanceof Error ? err.message : 'Portal navigation failed.',
        );
      }
    });
    const unsubPortalComplete = portalTransitionController.onComplete((snap) => {
      if (snap.state === 'open') {
        lastPhysicalRoomIdRef.current = null;
        completePortalOpen();
      }
    });
    const unsubPortalCancel = portalTransitionController.onCancel((_snap, reason) => {
      if (
        reason === 'escape' ||
        (reason !== 'external-navigation' && navigationIntentRef.current === 'portal')
      ) {
        cancelPortalToWorld();
      }
    });
    const unsubPortalFail = portalTransitionController.onFail((snap, error) => {
      window.dispatchEvent(
        new CustomEvent<SpatialInteractionStateSnapshot>(NOCTURNE_INTERACTION_STATE_EVENT, {
          detail: {
            id: snap.displayId ?? 'portal',
            state: 'error',
            label: error || 'Unable to open this display.',
          },
        }),
      );
      if (navigationIntentRef.current === 'portal') {
        cancelPortalToWorld();
      }
    });
    const unsubPortalClose = portalTransitionController.onCloseView(() => {
      // Reveal live 3D room beneath collapsing portal surface while preserving workspace state
      cancelPortalToWorld();
    });
    const onPopState = () => {
      lastPhysicalRoomIdRef.current = null;
      lastPhysicalDistrictIdRef.current = null;
      portalTransitionController.syncExternalRouteChange(
        window.location.pathname,
        window.location.search,
        { fromPopState: true },
      );
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      window.removeEventListener(NOCTURNE_OPEN_COLLAB_EVENT, onOpenCollab);
      window.removeEventListener(NOCTURNE_OPEN_SQUAD_STATION_EVENT, onOpenSquadStation);
      window.removeEventListener(NOCTURNE_OPEN_HIRING_HALL_EVENT, onOpenHiringHall);
      window.removeEventListener(NOCTURNE_OPEN_THEATRE_EVENT, onOpenTheatre);
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
      window.removeEventListener('nocturne:navigate', onSpatialNavigate);
      window.removeEventListener('nocturne:open-people', onOpenPeople);
      window.removeEventListener('popstate', onPopState);
      unsubPortalDisplay();
      unsubPortalState();
      unsubPortalNavigate();
      unsubPortalComplete();
      unsubPortalCancel();
      unsubPortalFail();
      unsubPortalClose();
    };
  }, [
    beginInAppNavigation,
    beginPortalNavigation,
    beginWorldTravel,
    cancelPortalToWorld,
    completePortalOpen,
    navigate,
  ]);

  // Track live player position only while the People / Cafeteria panel is open
  useEffect(() => {
    if (!peopleOpen) return;
    const onOrientation = (ev: Event) => {
      const snap = (ev as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (!snap || typeof snap.playerX !== 'number') return;
      setPlayerPos({ x: snap.playerX, y: snap.playerY, z: snap.playerZ });
    };
    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    return () => window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
  }, [peopleOpen]);

  // Keep portal origin state synchronized with direct URL / link / query navigation
  useEffect(() => {
    portalTransitionController.syncExternalRouteChange(pathname, search);
  }, [pathname, search]);

  // Actual route readiness gate: mark portal ready ONLY after destination route commits,
  // exits Suspense, has no ErrorBoundary crash, and is not a 404/missing route.
  useEffect(() => {
    const isNavigating =
      (portalSnap.state === 'approaching' || portalSnap.state === 'expanding') &&
      portalSnap.navigated &&
      !portalSnap.routeReady &&
      Boolean(portalSnap.expectedNavigation);
    if (!isNavigating || !portalSnap.expectedNavigation) return;

    const txId = portalSnap.transitionId;

    if (readiness.error) {
      portalTransitionController.fail(txId, readiness.error);
      return;
    }

    const committedRoute = `${readiness.committedPath}${readiness.committedSearch}`;
    const matchesExpected = portalTransitionController.matchesExpectedNavigation(
      readiness.committedPath,
      readiness.committedSearch,
      txId,
    );

    if (matchesExpected && readiness.isNotFound && readiness.missingRoute === committedRoute) {
      portalTransitionController.fail(txId, 'Destination chamber not found.');
      return;
    }

    if (matchesExpected && !readiness.isSuspended && !readiness.isNotFound) {
      portalTransitionController.markRouteReady(txId);
      return;
    }

    const timer = window.setTimeout(() => {
      const current = portalTransitionController.getSnapshot();
      if (current.transitionId === txId && current.navigated && !current.routeReady) {
        portalTransitionController.fail(txId, 'Destination timed out while loading.');
      }
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [
    portalSnap.state,
    portalSnap.transitionId,
    portalSnap.navigated,
    portalSnap.routeReady,
    portalSnap.expectedNavigation,
    readiness,
  ]);

  // Handle session expiration or sign-out cleanly during an active portal transition or open display
  useEffect(() => {
    const prevId = prevUserIdRef.current;
    const nextId = user?.id ?? null;
    prevUserIdRef.current = nextId;
    if (prevId !== null && nextId === null) {
      if (portalTransitionController.isActive()) {
        portalTransitionController.cancel('session-expired');
      } else if (portalTransitionController.isOpen()) {
        portalTransitionController.clearOpenOrigin('session-expired');
      }
      worldDisplayController.clearTransientState();
    }
  }, [user]);

  // Keep workspace restore synced to routes, while realtime public room membership is driven
  // by physical World movement (only project workspaces pin a project:<slug> scope).
  useEffect(() => {
    recordWorkspaceRoute(spatialLocation.routeKey, spatialLocation.roomId);
    setActiveProjectScope(
      spatialLocation.isProjectSanctuary && spatialLocation.projectSlug
        ? spatialLocation.projectSlug
        : null,
    );
  }, [
    spatialLocation.routeKey,
    spatialLocation.roomId,
    spatialLocation.isProjectSanctuary,
    spatialLocation.projectSlug,
    recordWorkspaceRoute,
    setActiveProjectScope,
  ]);

  useEffect(() => {
    const previous = lastSyncedDestinationRef.current;
    const isInitialLoad = previous === null;
    const action = buildRouteSyncAction(previous, destination, { isInitialLoad });

    if (
      panelScrollRef.current &&
      (!previous || previous.pathname !== destination.pathname || previous.roomId !== destination.roomId)
    ) {
      panelScrollRef.current.scrollTop = 0;
    }

    lastSyncedDestinationRef.current = destination;

    if (!worldEligible || !action.shouldTravelCamera) {
      if (lastPhysicalRoomIdRef.current && lastPhysicalRoomIdRef.current !== destination.roomId) {
        lastPhysicalRoomIdRef.current = null;
      }
      return;
    }

    // Do not trigger competing exterior/room camera travel when an active or open
    // portal transition owns the destination room camera choreography.
    const portalOwnedSnap = portalTransitionController.getSnapshot();
    if (
      (portalTransitionController.isActive() || portalTransitionController.isOpen()) &&
      portalOwnedSnap.roomId === action.targetRoomId
    ) {
      return;
    }
    // Do not duplicate or override camera travel when a physical room-travel command already
    // owns this room — including parameterized rooms (e.g. pd-project-tasks) that fall back
    // to a shared URL like /discover.
    const activePhysicalRoom = lastPhysicalRoomIdRef.current
      ? getEndpointRoomByRoomId(lastPhysicalRoomIdRef.current)
      : undefined;
    if (
      activePhysicalRoom &&
      (activePhysicalRoom.roomId === action.targetRoomId ||
        (navigationIntentRef.current === 'world-travel' &&
          normalizeRouteKey(getConcreteNavigationRoute(activePhysicalRoom)) ===
            normalizeRouteKey(`${pathname}${search}`)))
    ) {
      return;
    }
    // Do not pull the player into a room when an explicit plaza travel owns this district.
    if (
      lastPhysicalDistrictIdRef.current === destination.districtId &&
      navigationIntentRef.current === 'world-travel'
    ) {
      return;
    }
    if (lastPhysicalRoomIdRef.current && lastPhysicalRoomIdRef.current !== action.targetRoomId) {
      lastPhysicalRoomIdRef.current = null;
    }
    if (
      lastPhysicalDistrictIdRef.current &&
      lastPhysicalDistrictIdRef.current !== destination.districtId
    ) {
      lastPhysicalDistrictIdRef.current = null;
    }

    if (isInitialLoad && !worldReady) {
      pendingInitialCameraRoomRef.current = action.targetRoomId;
      return;
    }
    pendingInitialCameraRoomRef.current = null;

    window.dispatchEvent(
      new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
        detail: {
          roomId: action.targetRoomId,
          sameBuilding: action.sameBuilding,
          preserveWorkspace: true,
        },
      }),
    );
  }, [destination, worldReady, worldEligible]);

  // Once the persistent 3D world reports ready on an initial direct URL load, frame that room once.
  useEffect(() => {
    if (!worldEligible || !worldReady || !pendingInitialCameraRoomRef.current) return;
    const targetRoomId = pendingInitialCameraRoomRef.current;
    pendingInitialCameraRoomRef.current = null;
    const portalOwnedSnap = portalTransitionController.getSnapshot();
    if (
      (portalTransitionController.isActive() || portalTransitionController.isOpen()) &&
      portalOwnedSnap.roomId === targetRoomId
    ) {
      return;
    }
    if (lastPhysicalRoomIdRef.current === targetRoomId) {
      return;
    }
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
        detail: {
          roomId: targetRoomId,
          sameBuilding: false,
          preserveWorkspace: true,
        },
      }),
    );
  }, [worldReady, worldEligible]);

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

  const rawPresentationSlot = getActivePresentationSlot({
    isHomeHub,
    isProjectSanctuary,
    viewMode,
    workspaceMode,
    hudHidden,
  });
  const presentationSlot = rawPresentationSlot;
  const portalActive =
    physicalWorldEligible &&
    (portalSnap.state === 'preparing' ||
      portalSnap.state === 'approaching' ||
      portalSnap.state === 'expanding' ||
      portalSnap.state === 'collapsing' ||
      portalSnap.state === 'returning');
  // Preload lightweight shell transition modules so first navigation or portal click
  // never hits an empty <Suspense fallback={null}> blank frame.
  useEffect(() => {
    void loadAdaptiveWorkspaceHost();
    void loadArchitecturalRoomStage();
    if (physicalWorldEligible) {
      void loadPortalTransitionLayer();
    }
  }, [physicalWorldEligible]);
  // Reveal the real workspace underneath the portal fade-out once the route is ready
  // so there is zero gap flash back to the raw 3D world before snapping visible.
  const portalRevealingWorkspace =
    physicalWorldEligible &&
    portalSnap.state === 'expanding' &&
    portalSnap.routeReady &&
    portalSnap.progress >= 0.78;
  const showRoomStage =
    presentationSlot === 'adaptive-workspace' && (!portalActive || portalRevealingWorkspace);
  const showNotice = !spatialLocation.isAdmin && !hudHidden && Boolean(notice && notice.id !== dismissedId);
  const panelAccent =
    spatialTheme.accentHex ||
    (theme === 'dark' ? currentDistrict.accentCss : currentDistrict.accentCssLight);

  const webglAvailable =
    full3DEligible && !worldFallback && (capabilities.webgl2Supported || capabilities.webglSupported);
  const workspaceSource = resolveWorkspaceSource(
    physicalWorldEligible ? portalSnap.state : 'idle',
    physicalWorldEligible ? portalSnap.displayId : null,
  );
  const workspaceLayout = resolveAdaptiveWorkspaceLayout({
    viewport: adaptiveViewport,
    webglAvailable,
    worldNavigationAvailable: physicalWorldEligible,
    reducedMotion: capabilities.reducedMotion,
    explicitFocus: focusMode,
    isFull3DScene: isHomeHub || isProjectSanctuary,
    workspaceOpen: showRoomStage,
    portalActive,
    source: workspaceSource,
  });
  const workspaceIdentity = resolveWorkspaceIdentity({
    routeTitle: spatialLocation.room.label,
    routeRoomName: currentRoom.roomName,
    routeDistrictId: currentMasterplanDistrict,
    routeBayLabel: spatialTheme.bayLabel,
    routeAccentHex: panelAccent,
    portalState: portalSnap.state,
    portalDisplayId: portalSnap.displayId,
    portalRoomId: portalSnap.roomId,
    portalDistrictId: portalSnap.districtId,
    portalTitle: portalSnap.title,
    portalSectorCode: portalSnap.sectorCode,
    portalAccentHex: portalSnap.accentHex,
  });

  const handleReturnToWorld = useCallback(() => {
    enterWorld();
  }, [enterWorld]);

  const handleCancelPortal = useCallback(() => {
    portalTransitionController.cancel('escape');
  }, []);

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
        data-canonical-room={destination.roomId}
        data-destination-mapped={destination.isMapped ? 'true' : 'false'}
        data-world-eligible={full3DEligible ? 'true' : 'false'}
        data-world-lifecycle={worldLifecycle}
        data-full-3d-eligible={full3DEligible ? 'true' : 'false'}
        data-lite-world-eligible={worldAvailability.liteWorldEligible ? 'true' : 'false'}
        data-world-mode={worldAvailability.worldMode}
        data-device-class={worldAvailability.deviceClass}
        data-world-reason={worldAvailability.reason}
        data-experience-mode={experienceMode}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-3 focus:py-1.5 focus:bg-accent-solid focus:text-white focus:text-xs focus:font-bold"
        >
          Skip to main content
        </a>

        {/* ONE AUTHORITATIVE WORLD SURFACE: full/adaptive 3D on desktop & tablet, lightweight 2D map on mobile */}
        <div
          aria-hidden={full3DEligible ? workspaceLayout.suppressWorldRendering : workspaceMode !== 'explore'}
          data-world-suspended={workspaceLayout.suspendWorldInput ? 'true' : 'false'}
          data-world-suppressed={workspaceLayout.suppressWorldRendering ? 'true' : 'false'}
          className={`fixed inset-x-0 top-[44px] bottom-0 z-0 ${
            workspaceLayout.suspendWorldInput ? 'pointer-events-none' : ''
          }`}
          style={{
            visibility: full3DEligible && workspaceLayout.suppressWorldRendering ? 'hidden' : 'visible',
          }}
        >
          {full3DEligible ? (
            <WorldErrorBoundary fallback={<SpatialLiteWorldMap interactive />}>
              <Suspense fallback={<SpatialLiteWorldMap interactive />}>
                <SpatialWorldCanvas />
              </Suspense>
            </WorldErrorBoundary>
          ) : (
            <SpatialLiteWorldMap interactive />
          )}
        </div>

        {/* Minimal Global Top Bar — The ONLY persistent global utility layer */}
        <UnifiedTopBar />
        {pathname === '/' ? (
          <Suspense fallback={null}>
            <HomeFirstVisitGuide enabled />
          </Suspense>
        ) : null}
        <TransitionProgressChrome
          visible={physicalWorldEligible}
          reducedMotion={capabilities.reducedMotion}
          panelAccent={panelAccent}
        />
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
                      beginWorldTravel(targetRoute);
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
        {worldEligible ? (
          <Suspense fallback={null}>
            <SpatialWorldOverlay />
          </Suspense>
        ) : null}

        {loadedPanels.collaboration ? (
          <Suspense fallback={null}>
            <NocturneCollaborationPanel
              open={peopleOpen}
              onClose={() => {
                setPeopleOpen(false);
                setCollabNotice(null);
                setCollabPrefill(null);
                setCollabTab(undefined);
                setCollabSelectedUserId(null);
                setCollabSelectedUsername(null);
              }}
              roomLabel={spatialLocation.roomName}
              currentRoute={spatialLocation.routeKey}
              initialTab={collabTab}
              initialPrefill={collabPrefill}
              initialSelectedUserId={collabSelectedUserId}
              initialSelectedUsername={collabSelectedUsername}
              notice={collabNotice}
              playerPos={playerPos}
            />
          </Suspense>
        ) : null}

        {customizationRequest ? (
          <Suspense fallback={null}>
            <CustomizationPanel openRequest={customizationRequest} />
          </Suspense>
        ) : null}

        {loadedPanels.squadStation ? (
          <Suspense fallback={null}>
            <SquadStationPanel
              open={squadStationOpen}
              onClose={() => {
                setSquadStationOpen(false);
                setSquadStationTab(undefined);
                setSquadStationNotice(null);
              }}
              initialTab={squadStationTab}
              initialNotice={squadStationNotice}
            />
          </Suspense>
        ) : null}

        {loadedPanels.hiringHall ? (
          <Suspense fallback={null}>
            <HiringHallPanel
              open={hiringHallOpen}
              onClose={() => {
                setHiringHallOpen(false);
                setHiringHallTab(undefined);
                setHiringHallNotice(null);
              }}
              initialTab={hiringHallTab}
              initialNotice={hiringHallNotice}
            />
          </Suspense>
        ) : null}

        {loadedPanels.theatre ? (
          <Suspense fallback={null}>
            <CommunityTheatrePanel
              open={theatreOpen}
              onClose={() => {
                setTheatreOpen(false);
                setTheatreTab(undefined);
                setTheatreEventId(null);
                setTheatreNotice(null);
              }}
              initialTab={theatreTab}
              initialEventId={theatreEventId}
              initialNotice={theatreNotice}
            />
          </Suspense>
        ) : null}

        {/* Central Nexus Arrival Courtyard (/) — pointer-events-none overlay keeping both 3D and lite map interactive */}
        {presentationSlot === 'courtyard-overlay' ? (
          <main
            id="main-content"
            tabIndex={-1}
            className="pointer-events-none fixed inset-x-0 top-[44px] bottom-0 z-20 focus:outline-none"
          >
            {children}
          </main>
        ) : null}

        {/* Interactive 3D Project Sanctuary (/projects/:slug) — works with non-WebGL fallback on mobile */}
        {presentationSlot === 'sanctuary-overlay' ? (
          <main
            id="main-content"
            tabIndex={-1}
            className="pointer-events-none fixed inset-x-0 top-[44px] bottom-0 z-20 focus:outline-none"
          >
            {children}
          </main>
        ) : null}

        {/* Universal Spatial Room HUD (active across desktop 3D, adaptive tablet 3D, and mobile lite World) */}
        {physicalWorldEligible ? (
          <Suspense fallback={null}>
            <UniversalRoomHud
              hudHidden={hudHidden}
            showRoomStage={showRoomStage}
            portalState={portalSnap.state}
            workspaceReopenVisible={
              !hudHidden &&
              !portalActive &&
              !isHomeHub &&
              !isProjectSanctuary &&
              workspaceMode === 'explore'
            }
            isHomeHub={isHomeHub}
            isProjectSanctuary={isProjectSanctuary}
            viewMode={viewMode}
            workspaceMode={workspaceMode}
            routeRoomId={spatialLocation.roomId}
            currentRoute={`${pathname}${search}`}
            hasConcreteRouteParam={Boolean(
              spatialLocation.projectSlug || spatialLocation.room.route.includes(':') === false,
            )}
            worldFallback={!full3DEligible || worldFallback}
            featuredActivity={(() => {
              if (squadStationOpen || hiringHallOpen || theatreOpen || hudHidden) return null;
              const activeSpace = getSquadStationSpaceByRoomId(currentRoom.roomId);
              if (activeSpace) {
                return {
                  label: 'Squad Station',
                  testId: 'room-squad-station-button',
                  onClick: () => {
                    setSquadStationTab(activeSpace.defaultTab);
                    setSquadStationOpen(true);
                  },
                };
              }
              const activeHiringSpace = getHiringHallSpaceByRoomId(currentRoom.roomId);
              if (activeHiringSpace) {
                return {
                  label: 'Hiring Hall',
                  testId: 'room-hiring-hall-button',
                  onClick: () => {
                    setHiringHallTab(activeHiringSpace.defaultTab);
                    setHiringHallOpen(true);
                  },
                };
              }
              if (currentRoom.roomId === COMMUNITY_THEATRE_ROOM_ID) {
                return {
                  label: 'Community Theatre',
                  testId: 'room-theatre-button',
                  onClick: () => {
                    setTheatreTab('stage');
                    setTheatreOpen(true);
                  },
                };
              }
              return null;
            })()}
              onOpenWorkspaceFallback={openWork}
            />
          </Suspense>
        ) : null}

        {/* Recovery control when spatial HUD is hidden so users are never trapped */}
        {physicalWorldEligible && hudHidden ? (
          <button
            type="button"
            data-testid="restore-hud-button"
            onClick={() => setHudHidden(false)}
            aria-label="Show spatial HUD"
            className="fixed top-[54px] right-4 min-h-[36px] px-3 bg-canvas/95 border border-[var(--sketch-outline)]/40 hover:border-accent text-ink font-mono text-[10px] font-semibold uppercase tracking-[0.09em] inline-flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            style={{ zIndex: SPATIAL_OVERLAY_Z.buildingDirectory + 1 }}
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            Show HUD
          </button>
        ) : null}

        {/* Clear resume control when exploring a destination route's physical room */}
        {physicalWorldEligible && !hudHidden && !portalActive && !isHomeHub && !isProjectSanctuary && workspaceMode === 'explore' ? (
          <button
            type="button"
            data-testid="workspace-reopen-button"
            onClick={openWork}
            className="fixed right-4 min-h-[44px] sm:min-h-[36px] px-3.5 sm:px-3 bg-canvas/95 border border-[var(--sketch-outline)]/40 hover:border-accent text-ink font-mono text-[10px] font-semibold uppercase tracking-[0.09em] cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            style={{
              zIndex: SPATIAL_OVERLAY_Z.workspaceReopen,
              bottom: 'max(16px, env(safe-area-inset-bottom, 0px))',
            }}
          >
            Open workspace
          </button>
        ) : null}

        {/* Screen-space Portal Transition Layer (visual portal mask, zero duplicate route tree) */}
        {physicalWorldEligible ? (
          <Suspense fallback={null}>
            <PortalTransitionLayer />
          </Suspense>
        ) : null}

        {/* Phase 3 Adaptive Workspace Host (kept persistently mounted across routes to prevent host remount flashes; children only mount on workspace routes to avoid double-mounting home/sanctuary) */}
        <Suspense fallback={null}>
          <AdaptiveWorkspaceHost
            isVisible={!isHomeHub && !isProjectSanctuary && showRoomStage}
            layout={workspaceLayout}
            viewport={adaptiveViewport}
            identity={workspaceIdentity}
            districtLabel={currentDistrict.label}
            masterplanDistrict={currentMasterplanDistrict}
            spatialPresentation={presentation}
            portalState={physicalWorldEligible ? portalSnap.state : 'idle'}
            explicitFocus={focusMode}
            onToggleExplicitFocus={toggleFocusMode}
            onReturnToWorld={handleReturnToWorld}
            onCancelPortal={handleCancelPortal}
            portalActive={portalActive}
            shouldFocusOnOpen={physicalWorldEligible && workspaceIdentity.source === 'portal' && portalSnap.state === 'open'}
          >
            {!isHomeHub && !isProjectSanctuary ? (
              <ArchitecturalRoomStage
                districtId={currentMasterplanDistrict}
                bayLabel={spatialTheme.bayLabel}
                currentRoom={currentRoom}
                panelAccent={workspaceIdentity.accentHex}
                economyLabel={economyLabel}
                noticeBanner={noticeBanner}
                scrollRef={panelScrollRef}
                hideTopRule
                compactHeader
              >
                {children}
              </ArchitecturalRoomStage>
            ) : null}
          </AdaptiveWorkspaceHost>
        </Suspense>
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
