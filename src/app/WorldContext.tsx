import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from './AuthContext';
import { useSpatial } from './SpatialContext';
import {
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
} from '../lib/nocturneEvents';
import { getEndpointRoomByRoomId } from '../lib/nocturneEndpointRegistry';
import { resolvePhysicalDestination } from '../lib/nocturneNavigation';
import type { MasterplanDistrictId } from '../lib/nocturneMasterplan';
import { portalTransitionController } from '../lib/portalTransitionController';
import {
  buildSpatialTransitionPlan,
  mapTransitionKindToLegacyEventType,
  resolveSpatialLocation,
  resolveWorkspaceModeForNavigation,
  type NavigationIntent,
  type SpatialLocation,
  type SpatialTransitionState,
} from '../lib/spatialLocation';
import {
  planSpatialTransition,
  stepTransitionState,
} from '../lib/spatialTransitionManager';
import type { CommunityPost, ProjectSummary } from '../types/domain';
import {
  WORLD_HISTORY_STORAGE_KEY,
  getDistrictById,
  parseRecentWorldHistory,
  popSpatialReturnPoint,
  pushSpatialReturnPoint,
  recordRecentDistrict,
  recordRecentProject,
  resolveDistrictRoute,
  type ActiveProjectTelemetry,
  type RecentProjectItem,
  type SpatialReturnPoint,
  type WorldDistrictId,
  type WorldHistoryState,
  type WorldViewMode,
  type WorkspaceCompositionMode,
} from '../lib/spatialWorld';
import {
  EMPTY_SANCTUARY_SELECTION,
  type SanctuaryEntityType,
  type SanctuarySceneData,
  type SanctuarySelection,
  type SanctuaryZoneId,
} from '../lib/projectSanctuary';
import {
  EMPTY_TASK_FILTER,
  type TaskCourtFilter,
  type TaskRegionId,
} from '../lib/spatialTaskCourt';

export interface ProjectedDistrictLabel {
  id: WorldDistrictId;
  x: number;
  y: number;
  visible: boolean;
  distance: number;
}

export interface WorldHoveredEntity {
  kind: 'district' | 'project' | 'community' | 'sanctuary';
  id: string;
  label: string;
  subtitle: string;
  route: string;
  zone?: SanctuaryZoneId;
  entityType?: SanctuaryEntityType;
  x: number;
  y: number;
}

export type WorldEventType =
  | 'project_created'
  | 'project_selected'
  | 'task_completed'
  | 'milestone_updated'
  | 'document_opened'
  | 'destination_entered';

export interface WorldFeedbackEvent {
  seq: number;
  type: WorldEventType;
  targetId?: string;
  label?: string;
}

export type WorldDataStatus = 'loading' | 'ready' | 'error';

export interface PhysicalNavigationRequest {
  districtId?: MasterplanDistrictId;
  buildingId?: string;
  roomId?: string;
  route?: string;
  mode?: 'room' | 'plaza';
  instant?: boolean;
  /** Whether to update React Router URL to the target's route (default true). */
  syncRoute?: boolean;
}

interface WorldContextValue {
  location: SpatialLocation;
  transitionState: SpatialTransitionState;
  navigationIntent: NavigationIntent;
  beginWorldTravel: (targetRoute?: string) => void;
  travelToPhysicalDestination: (request: PhysicalNavigationRequest) => void;
  beginPortalNavigation: (targetRoute?: string) => void;
  completePortalOpen: () => void;
  cancelPortalToWorld: () => void;
  beginInAppNavigation: (targetRoute?: string) => void;
  activeDistrict: WorldDistrictId;
  viewMode: WorldViewMode;
  setViewMode: (mode: WorldViewMode) => void;
  workspaceMode: WorkspaceCompositionMode;
  setWorkspaceMode: (mode: WorkspaceCompositionMode) => void;
  enterFocusedWorkspace: () => void;
  exitFocusedWorkspace: () => void;
  toggleFocusedWorkspace: () => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  togglePanel: () => void;
  toggleOverview: () => void;
  toggleExplore: () => void;
  hudHidden: boolean;
  setHudHidden: (hidden: boolean) => void;
  toggleHudHidden: () => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  toggleShortcuts: () => void;
  flyToDistrict: (id: WorldDistrictId, options?: { openPanel?: boolean; routeOverride?: string; workspaceMode?: WorkspaceCompositionMode }) => void;
  enterOverview: () => void;
  returnToHub: () => void;
  previousContext: SpatialReturnPoint | null;
  returnToPreviousContext: () => void;
  worldReady: boolean;
  setWorldReady: (ready: boolean) => void;
  worldFallback: boolean;
  setWorldFallback: (fallback: boolean) => void;
  isWorldActive: boolean;
  hoveredEntity: WorldHoveredEntity | null;
  setHoveredEntity: (entity: WorldHoveredEntity | null) => void;
  projects: ProjectSummary[];
  posts: CommunityPost[];
  worldDataStatus: WorldDataStatus;
  retryWorldData: () => void;
  recentDistricts: WorldDistrictId[];
  recentProjects: RecentProjectItem[];
  cameraResetSeq: number;
  requestCameraReset: () => void;
  activeProjectTelemetry: ActiveProjectTelemetry | null;
  setActiveProjectTelemetry: (telemetry: ActiveProjectTelemetry | null) => void;
  selectedDiscoverSlug: string | null;
  setSelectedDiscoverSlug: (slug: string | null) => void;
  lastWorldEvent: WorldFeedbackEvent | null;
  emitWorldEvent: (event: Omit<WorldFeedbackEvent, 'seq'>) => void;
  isProjectSanctuary: boolean;
  projectSanctuaryData: SanctuarySceneData | null;
  setProjectSanctuaryData: (data: SanctuarySceneData | null) => void;
  sanctuarySelection: SanctuarySelection;
  setSanctuarySelection: (selection: SanctuarySelection) => void;
  sanctuaryEditing: boolean;
  setSanctuaryEditing: (editing: boolean) => void;
  sanctuaryLabelRefs: React.MutableRefObject<Partial<Record<SanctuaryZoneId, HTMLButtonElement | null>>>;
  focusedTaskRegion: TaskRegionId | null;
  setFocusedTaskRegion: (region: TaskRegionId | null) => void;
  taskCourtFilter: TaskCourtFilter;
  setTaskCourtFilter: (filter: TaskCourtFilter) => void;
  taskRegionLabelRefs: React.MutableRefObject<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>;
}

const WorldContext = createContext<WorldContextValue | null>(null);

function readHistoryFromStorage(): WorldHistoryState {
  if (typeof window === 'undefined') return { recentDistricts: [], recentProjects: [] };
  try {
    return parseRecentWorldHistory(window.localStorage.getItem(WORLD_HISTORY_STORAGE_KEY));
  } catch {
    return { recentDistricts: [], recentProjects: [] };
  }
}

function writeHistoryToStorage(history: WorldHistoryState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORLD_HISTORY_STORAGE_KEY, JSON.stringify(history));
  } catch {
    // Ignore storage access errors (private browsing / quota)
  }
}

export function WorldProvider({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { capabilities } = useSpatial();

  const location = useMemo(() => resolveSpatialLocation(pathname, search), [pathname, search]);
  const activeDistrict = location.appDistrictId;

  const [viewMode, setViewModeState] = useState<WorldViewMode>(() => location.defaultViewMode);
  const [workspaceMode, setWorkspaceModeState] = useState<WorkspaceCompositionMode>(
    () => location.defaultWorkspaceMode,
  );
  const [navigationIntent, setNavigationIntentState] = useState<NavigationIntent>(() =>
    location.isHome ? 'world-travel' : 'direct',
  );
  const [transitionState, setTransitionState] = useState<SpatialTransitionState>(() => ({
    active: false,
    kind: 'none',
    phase: 'idle',
    label: location.roomName,
    fromDistrictId: null,
    toDistrictId: location.districtId,
    toRoomId: location.roomId,
    progress: 1,
  }));
  const [hudHidden, setHudHidden] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [worldReady, setWorldReady] = useState(false);
  const [worldFallback, setWorldFallback] = useState(false);
  const [hoveredEntity, setHoveredEntity] = useState<WorldHoveredEntity | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [worldDataStatus, setWorldDataStatus] = useState<WorldDataStatus>('loading');
  const [dataLoadSeq, setDataLoadSeq] = useState(0);
  const [history, setHistory] = useState<WorldHistoryState>(readHistoryFromStorage);
  const [cameraResetSeq, setCameraResetSeq] = useState(0);
  const [activeProjectTelemetry, setActiveProjectTelemetryState] = useState<ActiveProjectTelemetry | null>(null);
  const [selectedDiscoverSlug, setSelectedDiscoverSlug] = useState<string | null>(null);
  const [lastWorldEvent, setLastWorldEvent] = useState<WorldFeedbackEvent | null>(null);
  const [returnStack, setReturnStack] = useState<SpatialReturnPoint[]>([]);
  const [projectSanctuaryData, setProjectSanctuaryDataState] = useState<SanctuarySceneData | null>(null);
  const [sanctuarySelection, setSanctuarySelectionState] = useState<SanctuarySelection>(EMPTY_SANCTUARY_SELECTION);
  const [sanctuaryEditing, setSanctuaryEditing] = useState(false);
  const [focusedTaskRegion, setFocusedTaskRegion] = useState<TaskRegionId | null>(null);
  const [taskCourtFilter, setTaskCourtFilter] = useState<TaskCourtFilter>(EMPTY_TASK_FILTER);
  const prevLocationRef = useRef<SpatialLocation | null>(null);

  const isProjectSanctuary = location.isProjectSanctuary;

  const sanctuaryLabelRefs = useRef<Partial<Record<SanctuaryZoneId, HTMLButtonElement | null>>>({});
  const taskRegionLabelRefs = useRef<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>({});
  const prevRouteRef = useRef<{ route: string; districtId: WorldDistrictId; label: string } | null>(null);
  const poppingRef = useRef(false);
  const eventSeqRef = useRef(0);
  const navigationIntentRef = useRef<NavigationIntent>(location.isHome ? 'world-travel' : 'direct');
  const workspaceModeRef = useRef<WorkspaceCompositionMode>(location.defaultWorkspaceMode);
  const pendingIntentRef = useRef<{ intent: NavigationIntent; targetPath?: string } | null>(null);
  const popstatePendingRef = useRef(false);
  navigationIntentRef.current = navigationIntent;
  workspaceModeRef.current = workspaceMode;

  const panelOpen =
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    activeDistrict !== 'home' &&
    !isProjectSanctuary;

  const setProjectSanctuaryData = useCallback((data: SanctuarySceneData | null) => {
    setProjectSanctuaryDataState(data);
  }, []);

  const setSanctuarySelection = useCallback((selection: SanctuarySelection) => {
    setSanctuarySelectionState(selection);
  }, []);

  const emitWorldEvent = useCallback((event: Omit<WorldFeedbackEvent, 'seq'>) => {
    eventSeqRef.current += 1;
    setLastWorldEvent({ ...event, seq: eventSeqRef.current });
  }, []);

  const setActiveProjectTelemetry = useCallback((telemetry: ActiveProjectTelemetry | null) => {
    setActiveProjectTelemetryState(telemetry);
  }, []);

  // Track real return-point stack across route destinations (ignoring same-page tab query changes)
  useEffect(() => {
    const districtMeta = getDistrictById(activeDistrict);
    const label =
      activeDistrict === 'projects' && pathname.startsWith('/projects/')
        ? activeProjectTelemetry?.name || decodeURIComponent(pathname.replace('/projects/', '')).replaceAll('-', ' ')
        : districtMeta.label;

    if (prevRouteRef.current && prevRouteRef.current.route !== pathname) {
      if (!poppingRef.current) {
        const prev = prevRouteRef.current;
        setReturnStack((stack) => pushSpatialReturnPoint(stack, prev));
      }
      poppingRef.current = false;
    }
    prevRouteRef.current = { route: pathname, districtId: activeDistrict, label };
  }, [pathname, activeDistrict, activeProjectTelemetry?.name]);

  // Clear project telemetry & sanctuary state when leaving /projects/:slug
  useEffect(() => {
    if (!isProjectSanctuary) {
      setActiveProjectTelemetryState(null);
      setProjectSanctuaryDataState(null);
      setSanctuarySelectionState(EMPTY_SANCTUARY_SELECTION);
      setSanctuaryEditing(false);
      setFocusedTaskRegion(null);
      setTaskCourtFilter(EMPTY_TASK_FILTER);
    }
  }, [isProjectSanctuary]);

  const normalizeTargetPath = useCallback((route?: string): string | undefined => {
    if (!route) return undefined;
    const [rawPath = '/'] = route.split('?');
    const clean = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    return clean.length > 1 ? clean.replace(/\/+$/, '') : '/';
  }, []);

  const setIntentImmediate = useCallback((next: NavigationIntent) => {
    navigationIntentRef.current = next;
    setNavigationIntentState(next);
  }, []);

  const beginWorldTravel = useCallback(
    (targetRoute?: string) => {
      const targetPath = normalizeTargetPath(targetRoute);
      pendingIntentRef.current = { intent: 'world-travel', targetPath };
      setIntentImmediate('world-travel');
      setViewModeState(targetPath === '/' ? 'overview' : 'district');
      setWorkspaceModeState('explore');
      setHoveredEntity(null);
    },
    [normalizeTargetPath, setIntentImmediate],
  );

  const travelToPhysicalDestination = useCallback(
    (request: PhysicalNavigationRequest) => {
      const target = resolvePhysicalDestination({
        districtId: request.districtId,
        buildingId: request.buildingId,
        roomId: request.roomId,
        route: request.route,
      });
      const shouldSyncRoute = request.syncRoute !== false;
      const mode = request.mode ?? 'room';

      // Set world-travel intent BEFORE dispatching travel or updating React Router
      // so the workspace never slams open prematurely during physical travel.
      beginWorldTravel(shouldSyncRoute ? target.route : undefined);

      if (mode === 'plaza') {
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: { districtId: target.districtId },
          }),
        );
      } else {
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
            detail: {
              roomId: target.roomId,
              districtId: target.districtId,
              buildingId: target.buildingId,
              sameBuilding: target.districtId === location.districtId,
              preserveWorkspace: false,
              instant: Boolean(request.instant),
            },
          }),
        );
      }

      if (shouldSyncRoute) {
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if (currentUrl !== target.route) {
          navigate(target.route);
        }
      }
    },
    [beginWorldTravel, location.districtId, navigate],
  );

  const beginPortalNavigation = useCallback(
    (targetRoute?: string) => {
      const targetPath = normalizeTargetPath(targetRoute);
      pendingIntentRef.current = { intent: 'portal', targetPath };
      setIntentImmediate('portal');
      setViewModeState('district');
      // Keep AdaptiveWorkspaceHost hidden until PortalTransitionController reaches 'open'
      setWorkspaceModeState('explore');
      setHoveredEntity(null);
    },
    [normalizeTargetPath, setIntentImmediate],
  );

  const completePortalOpen = useCallback(() => {
    pendingIntentRef.current = null;
    setIntentImmediate('portal');
    setViewModeState('district');
    setWorkspaceModeState((prev) => (prev === 'focused' ? 'focused' : 'destination'));
    setHoveredEntity(null);
  }, [setIntentImmediate]);

  const cancelPortalToWorld = useCallback(() => {
    pendingIntentRef.current = null;
    setIntentImmediate('world-travel');
    setWorkspaceModeState('explore');
  }, [setIntentImmediate]);

  const beginInAppNavigation = useCallback(
    (targetRoute?: string) => {
      const targetPath = normalizeTargetPath(targetRoute);
      if (targetPath === '/') {
        pendingIntentRef.current = { intent: 'world-travel', targetPath: '/' };
        setIntentImmediate('world-travel');
        setViewModeState('overview');
        setWorkspaceModeState('explore');
        setHoveredEntity(null);
        return;
      }
      pendingIntentRef.current = { intent: 'in-app', targetPath };
      setIntentImmediate('in-app');
      setViewModeState('district');
      setWorkspaceModeState((prev) => (prev === 'focused' ? 'focused' : 'destination'));
      setHoveredEntity(null);
    },
    [normalizeTargetPath, setIntentImmediate],
  );

  // Track browser back/forward (popstate) and physical world travel events deterministically (no timers)
  useEffect(() => {
    const onPopState = () => {
      popstatePendingRef.current = true;
    };
    const onRoomTravel = (e: Event) => {
      const detail = (e as CustomEvent<{ roomId?: string; preserveWorkspace?: boolean }>).detail;
      if (detail?.preserveWorkspace) return;
      const room = detail?.roomId ? getEndpointRoomByRoomId(detail.roomId) : undefined;
      beginWorldTravel(room?.route);
    };
    const onMasterplanTravel = () => {
      beginWorldTravel();
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
    };
  }, [beginWorldTravel]);

  // Sync spatial composition & deterministic transition state cleanly on every route/query change
  useEffect(() => {
    const prevLoc = prevLocationRef.current;
    prevLocationRef.current = location;
    const isInitialLoad = prevLoc === null;
    const fromPopState = popstatePendingRef.current;
    popstatePendingRef.current = false;

    const plan = buildSpatialTransitionPlan(prevLoc, location, {
      reducedMotion: capabilities.reducedMotion,
    });
    setTransitionState(plan);

    const currentPathNorm = normalizeTargetPath(location.pathname) ?? '/';
    const pending = pendingIntentRef.current;
    const portalSnap = portalTransitionController.getSnapshot();

    let effectiveIntent: NavigationIntent;
    if (location.isHome) {
      effectiveIntent = 'world-travel';
      pendingIntentRef.current = null;
    } else if (pending && (!pending.targetPath || pending.targetPath === currentPathNorm)) {
      effectiveIntent = pending.intent;
      pendingIntentRef.current = null;
    } else if (
      portalTransitionController.isActive() &&
      portalTransitionController.matchesExpectedNavigation(location.pathname, location.search)
    ) {
      effectiveIntent = 'portal';
      pendingIntentRef.current = null;
    } else if (fromPopState) {
      effectiveIntent = 'direct';
      pendingIntentRef.current = null;
    } else if (isInitialLoad) {
      effectiveIntent = pending?.intent ?? 'direct';
      pendingIntentRef.current = null;
    } else if (
      navigationIntentRef.current === 'world-travel' &&
      workspaceModeRef.current === 'explore'
    ) {
      // Do not allow passive route sync to override an active physical exploration intent.
      effectiveIntent = 'world-travel';
    } else {
      effectiveIntent = 'in-app';
    }

    const resolved = resolveWorkspaceModeForNavigation({
      location,
      intent: effectiveIntent,
      previousWorkspaceMode: workspaceModeRef.current,
      portalState: portalSnap.state,
    });
    setIntentImmediate(resolved.intent);
    setViewModeState(resolved.viewMode);
    setWorkspaceModeState(resolved.workspaceMode);
    setHoveredEntity(null);
    if (!location.isHome) {
      emitWorldEvent({ type: 'destination_entered', targetId: location.appDistrictId });
    }

    if (!plan.active || capabilities.reducedMotion || !prevLoc) return;

    let managed = planSpatialTransition({
      id: Date.now(),
      type: mapTransitionKindToLegacyEventType(plan.kind),
      label: plan.label,
      fromDistrictId: prevLoc.districtId,
      toDistrictId: location.districtId,
      roomId: location.roomId,
      route: location.routeKey,
      reducedMotion: capabilities.reducedMotion,
    });
    let cancelled = false;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      if (cancelled) return;
      const dtMs = Math.min(80, Math.max(0, now - lastTs));
      lastTs = now;
      managed = stepTransitionState(managed, dtMs);
      setTransitionState({
        active: managed.phase !== 'complete',
        kind: plan.kind,
        phase: managed.phase,
        label: plan.label,
        fromDistrictId: plan.fromDistrictId,
        toDistrictId: plan.toDistrictId,
        toRoomId: plan.toRoomId,
        progress: managed.progress,
      });
      if (managed.phase !== 'complete') {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [location, emitWorldEvent, capabilities.reducedMotion]);

  // Persist real district visits (excluding home)
  useEffect(() => {
    if (activeDistrict === 'home') return;
    setHistory((prev) => {
      if (prev.recentDistricts[0] === activeDistrict) return prev;
      const next = recordRecentDistrict(prev, activeDistrict);
      writeHistoryToStorage(next);
      return next;
    });
  }, [activeDistrict]);

  // Persist real project visits when navigating to /projects/:slug
  useEffect(() => {
    const match = /^\/projects\/([^/]+)$/.exec(pathname);
    if (!match) return;
    const rawSlug = decodeURIComponent(match[1]);
    if (rawSlug === 'create') return;
    const found = projects.find((p) => p.slug === rawSlug);
    const displayName = activeProjectTelemetry?.slug === rawSlug
      ? activeProjectTelemetry.name
      : found?.name ?? rawSlug.replaceAll('-', ' ');
    setHistory((prev) => {
      if (prev.recentProjects[0]?.slug === rawSlug && prev.recentProjects[0]?.name === displayName) {
        return prev;
      }
      const next = recordRecentProject(prev, { slug: rawSlug, name: displayName });
      writeHistoryToStorage(next);
      return next;
    });
  }, [pathname, projects, activeProjectTelemetry]);

  // Fetch real live ecosystem records for spatial monoliths, network lattice, and quick resume
  useEffect(() => {
    let active = true;
    setWorldDataStatus('loading');
    Promise.allSettled([
      apiRequest<{ projects: ProjectSummary[] }>('/api/projects'),
      apiRequest<{ posts: CommunityPost[] }>('/api/community'),
    ]).then(([projRes, postRes]) => {
      if (!active) return;
      const projOk = projRes.status === 'fulfilled';
      const postOk = postRes.status === 'fulfilled';
      if (projOk && Array.isArray(projRes.value.projects)) setProjects(projRes.value.projects);
      if (postOk && Array.isArray(postRes.value.posts)) setPosts(postRes.value.posts);
      if (!projOk && !postOk) {
        setWorldDataStatus('error');
      } else {
        setWorldDataStatus('ready');
      }
    });
    return () => {
      active = false;
    };
  }, [dataLoadSeq]);

  const retryWorldData = useCallback(() => {
    setDataLoadSeq((n) => n + 1);
  }, []);

  const setWorkspaceMode = useCallback(
    (mode: WorkspaceCompositionMode) => {
      setViewModeState(activeDistrict === 'home' ? 'overview' : 'district');
      if (activeDistrict === 'home' || mode === 'explore') {
        pendingIntentRef.current = null;
        setIntentImmediate('world-travel');
        setWorkspaceModeState('explore');
      } else {
        if (navigationIntentRef.current === 'world-travel') {
          setIntentImmediate('in-app');
        }
        setWorkspaceModeState(mode);
      }
      setHoveredEntity(null);
    },
    [activeDistrict, setIntentImmediate],
  );

  const setPanelOpen = useCallback(
    (open: boolean) => {
      setViewModeState('district');
      setWorkspaceModeState(activeDistrict === 'home' || !open ? 'explore' : 'destination');
    },
    [activeDistrict],
  );

  const setViewMode = useCallback(
    (mode: WorldViewMode) => {
      setViewModeState(mode);
      if (mode === 'explore') {
        setWorkspaceModeState('explore');
      } else if (mode === 'district' && activeDistrict !== 'home') {
        setWorkspaceModeState((cur) => (cur === 'explore' ? 'destination' : cur));
      }
    },
    [activeDistrict],
  );

  const enterFocusedWorkspace = useCallback(() => {
    if (activeDistrict === 'home') return;
    setViewModeState('district');
    setWorkspaceModeState('focused');
    setHoveredEntity(null);
  }, [activeDistrict]);

  const exitFocusedWorkspace = useCallback(() => {
    if (activeDistrict === 'home') return;
    setViewModeState('district');
    setWorkspaceModeState('destination');
  }, [activeDistrict]);

  const toggleFocusedWorkspace = useCallback(() => {
    if (activeDistrict === 'home') return;
    setViewModeState('district');
    setWorkspaceModeState((prev) => (prev === 'focused' ? 'destination' : 'focused'));
  }, [activeDistrict]);

  const togglePanel = useCallback(() => {
    if (activeDistrict === 'home') return;
    setViewModeState('district');
    setWorkspaceModeState((prev) => (prev === 'explore' ? 'destination' : 'explore'));
  }, [activeDistrict]);

  const toggleOverview = useCallback(() => {
    setViewModeState((prev) => {
      const next = prev === 'overview' ? 'district' : 'overview';
      if (next === 'district' && activeDistrict !== 'home') {
        setWorkspaceModeState((cur) => (cur === 'explore' ? 'destination' : cur));
      }
      return next;
    });
  }, [activeDistrict]);

  const toggleExplore = useCallback(() => {
    setViewModeState('district');
    setWorkspaceModeState((prev) => {
      if (activeDistrict === 'home') return 'explore';
      return prev === 'explore' ? 'destination' : 'explore';
    });
  }, [activeDistrict]);

  const toggleHudHidden = useCallback(() => {
    setHudHidden((prev) => !prev);
  }, []);

  const toggleShortcuts = useCallback(() => {
    setShortcutsOpen((prev) => !prev);
  }, []);

  const flyToDistrict = useCallback(
    (
      id: WorldDistrictId,
      options?: { openPanel?: boolean; routeOverride?: string; workspaceMode?: WorkspaceCompositionMode },
    ) => {
      const targetRoute =
        options?.routeOverride ??
        resolveDistrictRoute(id, {
          username: user?.username ?? null,
          recentProjectSlug: history.recentProjects[0]?.slug ?? null,
          firstProjectSlug: projects[0]?.slug ?? null,
        });
      setHudHidden(false);
      setShortcutsOpen(false);
      const nextMode: WorkspaceCompositionMode =
        id === 'home'
          ? 'explore'
          : options?.workspaceMode ?? (options?.openPanel === false ? 'explore' : 'destination');
      if (id === 'home' || nextMode === 'explore') {
        beginWorldTravel(targetRoute);
      } else {
        beginInAppNavigation(targetRoute);
        setWorkspaceModeState(nextMode);
      }
      if (pathname === targetRoute) {
        setCameraResetSeq((n) => n + 1);
      } else {
        navigate(targetRoute);
      }
    },
    [beginInAppNavigation, beginWorldTravel, history.recentProjects, navigate, pathname, projects, user?.username],
  );

  const enterOverview = useCallback(() => {
    setHudHidden(false);
    setShortcutsOpen(false);
    setViewModeState('overview');
  }, []);

  const returnToHub = useCallback(() => {
    setHudHidden(false);
    setShortcutsOpen(false);
    beginWorldTravel('/');
    if (pathname === '/') {
      setCameraResetSeq((n) => n + 1);
    } else {
      navigate('/');
    }
  }, [beginWorldTravel, navigate, pathname]);

  const returnToPreviousContext = useCallback(() => {
    const { target, rest } = popSpatialReturnPoint(returnStack);
    if (!target) {
      returnToHub();
      return;
    }
    poppingRef.current = true;
    setReturnStack(rest);
    setHudHidden(false);
    setShortcutsOpen(false);
    if (target.districtId === 'home') {
      beginWorldTravel('/');
    } else {
      beginInAppNavigation(target.route);
    }
    navigate(target.route);
  }, [beginInAppNavigation, beginWorldTravel, navigate, returnStack, returnToHub]);

  const requestCameraReset = useCallback(() => {
    setCameraResetSeq((n) => n + 1);
  }, []);

  const isWorldActive = worldReady && !worldFallback;
  const previousContext = returnStack.length > 0 ? returnStack[returnStack.length - 1] : null;

  const value = useMemo<WorldContextValue>(
    () => ({
      location,
      transitionState,
      activeDistrict,
      viewMode,
      setViewMode,
      workspaceMode,
      setWorkspaceMode,
      navigationIntent,
      beginWorldTravel,
      travelToPhysicalDestination,
      beginPortalNavigation,
      completePortalOpen,
      cancelPortalToWorld,
      beginInAppNavigation,
      enterFocusedWorkspace,
      exitFocusedWorkspace,
      toggleFocusedWorkspace,
      panelOpen,
      setPanelOpen,
      togglePanel,
      toggleOverview,
      toggleExplore,
      hudHidden,
      setHudHidden,
      toggleHudHidden,
      shortcutsOpen,
      setShortcutsOpen,
      toggleShortcuts,
      flyToDistrict,
      enterOverview,
      returnToHub,
      previousContext,
      returnToPreviousContext,
      worldReady,
      setWorldReady,
      worldFallback,
      setWorldFallback,
      isWorldActive,
      hoveredEntity,
      setHoveredEntity,
      projects,
      posts,
      worldDataStatus,
      retryWorldData,
      recentDistricts: history.recentDistricts,
      recentProjects: history.recentProjects,
      cameraResetSeq,
      requestCameraReset,
      activeProjectTelemetry,
      setActiveProjectTelemetry,
      selectedDiscoverSlug,
      setSelectedDiscoverSlug,
      lastWorldEvent,
      emitWorldEvent,
      isProjectSanctuary,
      projectSanctuaryData,
      setProjectSanctuaryData,
      sanctuarySelection,
      setSanctuarySelection,
      sanctuaryEditing,
      setSanctuaryEditing,
      sanctuaryLabelRefs,
      focusedTaskRegion,
      setFocusedTaskRegion,
      taskCourtFilter,
      setTaskCourtFilter,
      taskRegionLabelRefs,
    }),
    [
      location,
      transitionState,
      activeDistrict,
      viewMode,
      setViewMode,
      workspaceMode,
      setWorkspaceMode,
      navigationIntent,
      beginWorldTravel,
      travelToPhysicalDestination,
      beginPortalNavigation,
      completePortalOpen,
      cancelPortalToWorld,
      beginInAppNavigation,
      enterFocusedWorkspace,
      exitFocusedWorkspace,
      toggleFocusedWorkspace,
      panelOpen,
      setPanelOpen,
      togglePanel,
      toggleOverview,
      toggleExplore,
      hudHidden,
      toggleHudHidden,
      shortcutsOpen,
      toggleShortcuts,
      flyToDistrict,
      enterOverview,
      returnToHub,
      previousContext,
      returnToPreviousContext,
      worldReady,
      worldFallback,
      isWorldActive,
      hoveredEntity,
      projects,
      posts,
      worldDataStatus,
      retryWorldData,
      history.recentDistricts,
      history.recentProjects,
      cameraResetSeq,
      requestCameraReset,
      activeProjectTelemetry,
      setActiveProjectTelemetry,
      selectedDiscoverSlug,
      lastWorldEvent,
      emitWorldEvent,
      isProjectSanctuary,
      projectSanctuaryData,
      setProjectSanctuaryData,
      sanctuarySelection,
      setSanctuarySelection,
      sanctuaryEditing,
      focusedTaskRegion,
      taskCourtFilter,
    ],
  );

  return <WorldContext.Provider value={value}>{children}</WorldContext.Provider>;
}

export function useWorld(): WorldContextValue {
  const ctx = useContext(WorldContext);
  if (!ctx) {
    throw new Error('useWorld must be used within WorldProvider');
  }
  return ctx;
}

export function useOptionalWorld(): WorldContextValue | null {
  return useContext(WorldContext);
}
