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
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuthUser } from './AuthContext';
import { useSpatialCapabilities, useSpatialSettingsActions } from './SpatialContext';
import {
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  type NocturneOrientationSnapshot,
  type TransitJourneySnapshot,
} from '../lib/nocturneEvents';
import {
  deriveWorldLifecycle,
  publishArrivalHomeRoam,
  publishArrivalLifecycle,
  publishArrivalOrientation,
  publishArrivalTransit,
  resetArrivalForHomeReturn,
  type WorldLifecycleState,
} from '../lib/worldArrivalState';
import { getCurrentWorldAvailability } from '../hooks/useWorldAvailability';
import {
  LAST_WORK_ROUTE_STORAGE_KEY,
  resolveEnterWorldAction,
  resolveExperienceMode,
  resolveOpenWorkAction,
  sanitizeWorkRoute,
  type ExperienceMode,
} from '../lib/experienceSwitch';
import {
  getEndpointRoomByRoomId,
  isDynamicRouteTemplate,
} from '../lib/nocturneEndpointRegistry';
import { resolveNavigationDecision } from '../lib/destinationResolver';
import { resolvePhysicalDestination } from '../lib/nocturneNavigation';
import type { MasterplanDistrictId } from '../lib/nocturneMasterplan';
import { portalTransitionController } from '../lib/portalTransitionController';
import {
  buildSpatialTransitionPlan,
  mapTransitionKindToLegacyEventType,
  resolveSpatialLocation,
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
  applyNavigationToHistory,
  buildSpatialHistoryLabel,
  createInitialSpatialHistory,
  getPreviousSpatialContext,
  matchesPendingIntentTarget,
  normalizeRouteKey,
  readBrowserHistoryIdx,
  readBrowserHistoryKey,
  restoreSpatialHistory,
  SPATIAL_HISTORY_STORAGE_KEY,
  updateCurrentHistoryEntryState,
  type PreviousSpatialContext,
  type SpatialHistoryEntry,
  type SpatialHistoryState,
} from '../lib/spatialHistory';
import {
  WORLD_HISTORY_STORAGE_KEY,
  parseRecentWorldHistory,
  recordRecentDistrict,
  recordRecentProject,
  resolveDistrictRoute,
  type ActiveProjectTelemetry,
  type RecentProjectItem,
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
  experienceMode: ExperienceMode;
  lastWorkRoute: string | null;
  enterWorld: () => void;
  openWork: () => void;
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
  previousContext: PreviousSpatialContext | null;
  returnToPreviousContext: () => void;
  worldReady: boolean;
  setWorldReady: (ready: boolean) => void;
  worldFallback: boolean;
  setWorldFallback: (fallback: boolean) => void;
  worldError: string | null;
  setWorldError: (error: string | null) => void;
  worldLifecycle: WorldLifecycleState;
  worldRetrySeq: number;
  retryWorld3D: () => void;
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
type WorldShellContextValue = Pick<
  WorldContextValue,
  | 'location'
  | 'navigationIntent'
  | 'beginWorldTravel'
  | 'travelToPhysicalDestination'
  | 'beginPortalNavigation'
  | 'completePortalOpen'
  | 'cancelPortalToWorld'
  | 'beginInAppNavigation'
  | 'activeDistrict'
  | 'viewMode'
  | 'setViewMode'
  | 'workspaceMode'
  | 'setWorkspaceMode'
  | 'enterFocusedWorkspace'
  | 'exitFocusedWorkspace'
  | 'toggleFocusedWorkspace'
  | 'experienceMode'
  | 'enterWorld'
  | 'openWork'
  | 'hudHidden'
  | 'setHudHidden'
  | 'isProjectSanctuary'
  | 'worldReady'
  | 'worldFallback'
  | 'worldLifecycle'
>;
const WorldShellContext = createContext<WorldShellContextValue | null>(null);
type WorldTopBarContextValue = Pick<
  WorldContextValue,
  | 'location'
  | 'previousContext'
  | 'returnToPreviousContext'
  | 'recentProjects'
  | 'beginInAppNavigation'
  | 'beginWorldTravel'
  | 'travelToPhysicalDestination'
  | 'experienceMode'
  | 'lastWorkRoute'
  | 'enterWorld'
  | 'openWork'
>;
const WorldTopBarContext = createContext<WorldTopBarContextValue | null>(null);
type WorldLandingContextValue = Pick<
  WorldContextValue,
  | 'recentProjects'
  | 'lastWorkRoute'
  | 'worldReady'
  | 'worldFallback'
  | 'worldError'
  | 'retryWorld3D'
  | 'travelToPhysicalDestination'
  | 'beginInAppNavigation'
>;
const WorldLandingContext = createContext<WorldLandingContextValue | null>(null);
type WorldCanvasContextValue = Pick<
  WorldContextValue,
  | 'activeDistrict'
  | 'viewMode'
  | 'workspaceMode'
  | 'panelOpen'
  | 'hudHidden'
  | 'flyToDistrict'
  | 'worldReady'
  | 'setWorldReady'
  | 'setWorldFallback'
  | 'setWorldError'
  | 'worldRetrySeq'
  | 'setHoveredEntity'
  | 'projects'
  | 'posts'
  | 'cameraResetSeq'
  | 'activeProjectTelemetry'
  | 'selectedDiscoverSlug'
  | 'lastWorldEvent'
  | 'isProjectSanctuary'
  | 'projectSanctuaryData'
  | 'setSanctuarySelection'
  | 'sanctuarySelection'
  | 'sanctuaryEditing'
  | 'sanctuaryLabelRefs'
  | 'focusedTaskRegion'
  | 'setFocusedTaskRegion'
  | 'taskCourtFilter'
  | 'taskRegionLabelRefs'
>;
const WorldCanvasContext = createContext<WorldCanvasContextValue | null>(null);
const WorldTransitionContext = createContext<SpatialTransitionState | null>(null);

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

function readSpatialHistoryFromStorage(currentEntry: SpatialHistoryEntry): SpatialHistoryState {
  if (typeof window === 'undefined') return createInitialSpatialHistory(currentEntry);
  try {
    return restoreSpatialHistory(
      window.sessionStorage.getItem(SPATIAL_HISTORY_STORAGE_KEY),
      currentEntry,
    );
  } catch {
    // Storage may be disabled; retain the same safe direct-load behavior.
    return createInitialSpatialHistory(currentEntry);
  }
}

function readLastWorkRouteFromStorage(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return sanitizeWorkRoute(window.sessionStorage.getItem(LAST_WORK_ROUTE_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeLastWorkRouteToStorage(route: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(LAST_WORK_ROUTE_STORAGE_KEY, route);
  } catch {
    // Ignore storage access errors
  }
}

export function WorldProvider({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const user = useAuthUser();
  const capabilities = useSpatialCapabilities();
  const { updateRenderSettings } = useSpatialSettingsActions();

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
  const [worldError, setWorldError] = useState<string | null>(null);
  const [worldRetrySeq, setWorldRetrySeq] = useState(0);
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
  const [spatialHistory, setSpatialHistory] = useState<SpatialHistoryState>(() => {
    const browserHistoryState = typeof window !== 'undefined' ? window.history.state : null;
    const idx = readBrowserHistoryIdx(browserHistoryState) ?? 0;
    return readSpatialHistoryFromStorage({
      idx,
      historyKey: readBrowserHistoryKey(browserHistoryState) ?? undefined,
      route: location.routeKey,
      pathname: location.pathname,
      search: location.search,
      districtId: location.appDistrictId,
      masterplanDistrictId: location.districtId,
      buildingId: location.buildingId,
      roomId: location.roomId,
      label: buildSpatialHistoryLabel(location),
      workspaceMode: location.defaultWorkspaceMode,
      viewMode: location.defaultViewMode,
      intent: location.isHome ? 'world-travel' : 'direct',
    });
  });
  const [projectSanctuaryData, setProjectSanctuaryDataState] = useState<SanctuarySceneData | null>(null);
  const [sanctuarySelection, setSanctuarySelectionState] = useState<SanctuarySelection>(EMPTY_SANCTUARY_SELECTION);
  const [sanctuaryEditing, setSanctuaryEditing] = useState(false);
  const [focusedTaskRegion, setFocusedTaskRegion] = useState<TaskRegionId | null>(null);
  const [taskCourtFilter, setTaskCourtFilter] = useState<TaskCourtFilter>(EMPTY_TASK_FILTER);
  const [lastWorkRoute, setLastWorkRoute] = useState<string | null>(() => {
    if (!location.isHome) return sanitizeWorkRoute(location.routeKey);
    return readLastWorkRouteFromStorage();
  });
  const lastWorkWorkspaceModeRef = useRef<Exclude<WorkspaceCompositionMode, 'explore'>>(
    location.defaultWorkspaceMode === 'focused' ? 'focused' : 'destination',
  );
  const prevLocationRef = useRef<SpatialLocation | null>(null);

  const isProjectSanctuary = location.isProjectSanctuary;

  const sanctuaryLabelRefs = useRef<Partial<Record<SanctuaryZoneId, HTMLButtonElement | null>>>({});
  const taskRegionLabelRefs = useRef<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>({});
  const spatialHistoryRef = useRef<SpatialHistoryState>(spatialHistory);
  const fallbackHistoryIdxRef = useRef<number>(spatialHistory.currentIdx);
  const eventSeqRef = useRef(0);
  const navigationIntentRef = useRef<NavigationIntent>(location.isHome ? 'world-travel' : 'direct');
  const workspaceModeRef = useRef<WorkspaceCompositionMode>(location.defaultWorkspaceMode);
  const viewModeRef = useRef<WorldViewMode>(location.defaultViewMode);
  const hudHiddenRef = useRef<boolean>(false);
  const pendingIntentRef = useRef<{ intent: NavigationIntent; targetPath?: string } | null>(null);
  spatialHistoryRef.current = spatialHistory;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(SPATIAL_HISTORY_STORAGE_KEY, JSON.stringify(spatialHistory));
    } catch {
      // Keep navigation functional when session storage is unavailable or full.
    }
  }, [spatialHistory]);
  navigationIntentRef.current = navigationIntent;
  workspaceModeRef.current = workspaceMode;
  viewModeRef.current = viewMode;
  hudHiddenRef.current = hudHidden;
  if (!location.isHome && workspaceMode !== 'explore') {
    lastWorkWorkspaceModeRef.current = workspaceMode;
  }

  useEffect(() => {
    if (location.isHome) return;
    const sanitized = sanitizeWorkRoute(location.routeKey);
    if (!sanitized) return;
    setLastWorkRoute((prev) => (prev === sanitized ? prev : sanitized));
    writeLastWorkRouteToStorage(sanitized);
  }, [location.isHome, location.routeKey]);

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

  const patchCurrentHistoryEntry = useCallback(
    (
      patch: Partial<
        Pick<
          SpatialHistoryEntry,
          'workspaceMode' | 'viewMode' | 'intent' | 'label' | 'roomId' | 'buildingId' | 'masterplanDistrictId'
        >
      >,
    ) => {
      setSpatialHistory((prev) => {
        const next = updateCurrentHistoryEntryState(prev, patch);
        spatialHistoryRef.current = next;
        return next;
      });
    },
    [],
  );

  // Refresh the current history slot's label once real project telemetry resolves
  useEffect(() => {
    if (!isProjectSanctuary || !activeProjectTelemetry?.name) return;
    const nextLabel = buildSpatialHistoryLabel(location, activeProjectTelemetry.name);
    patchCurrentHistoryEntry({ label: nextLabel });
  }, [isProjectSanctuary, activeProjectTelemetry?.name, location, patchCurrentHistoryEntry]);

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

  const normalizeTargetRoute = useCallback((route?: string): string | undefined => {
    if (!route) return undefined;
    return normalizeRouteKey(route);
  }, []);

  const setIntentImmediate = useCallback((next: NavigationIntent) => {
    navigationIntentRef.current = next;
    setNavigationIntentState(next);
  }, []);

  const cancelPortalIfCompeting = useCallback((targetKey?: string) => {
    const portalSnap = portalTransitionController.getSnapshot();
    if (!portalTransitionController.isActive() && !portalTransitionController.isOpen()) return;
    if (
      targetKey &&
      portalSnap.destinationRoute &&
      normalizeRouteKey(portalSnap.destinationRoute) === targetKey
    ) {
      return;
    }
    portalTransitionController.cancel('external-navigation');
  }, []);

  const beginWorldTravel = useCallback(
    (targetRoute?: string) => {
      const targetKey = normalizeTargetRoute(targetRoute);
      if (targetKey === '/') {
        resetArrivalForHomeReturn();
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
        // Returning home is a physical World action as well as a route/camera change.
        // Re-enter the real Central Nexus plaza so the next orientation snapshot cannot
        // mark the user as away from arrival and hide the landing signposts again.
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: { districtId: 'central-nexus', intentAlreadySet: true },
          }),
        );
      }
      cancelPortalIfCompeting(targetKey);
      const isSameRoute =
        !targetKey || matchesPendingIntentTarget(targetKey, location.routeKey, location.pathname);
      pendingIntentRef.current = isSameRoute ? null : { intent: 'world-travel', targetPath: targetKey };
      const nextViewMode: WorldViewMode = targetKey === '/' ? 'overview' : 'district';
      setIntentImmediate('world-travel');
      setViewModeState(nextViewMode);
      setWorkspaceModeState('explore');
      setHoveredEntity(null);
      if (isSameRoute) {
        patchCurrentHistoryEntry({
          workspaceMode: 'explore',
          viewMode: nextViewMode,
          intent: 'world-travel',
        });
      }
    },
    [cancelPortalIfCompeting, location.pathname, location.routeKey, normalizeTargetRoute, patchCurrentHistoryEntry, setIntentImmediate],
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

      // Set world-travel intent and cancel any competing portal BEFORE dispatching travel or updating React Router
      // so the workspace never slams open prematurely during physical travel.
      beginWorldTravel(shouldSyncRoute ? target.route : undefined);

      if (mode === 'plaza') {
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: { districtId: target.districtId, intentAlreadySet: true },
          }),
        );
      } else {
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
            detail: {
              roomId: target.roomId,
              districtId: target.districtId,
              buildingId: target.buildingId,
              route: target.route,
              sameBuilding: target.districtId === location.districtId,
              preserveWorkspace: false,
              intentAlreadySet: true,
              instant: Boolean(request.instant),
            },
          }),
        );
      }

      if (shouldSyncRoute) {
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if (normalizeRouteKey(currentUrl) !== normalizeRouteKey(target.route)) {
          navigate(target.route);
        }
      }
    },
    [beginWorldTravel, location.districtId, navigate],
  );

  const beginPortalNavigation = useCallback(
    (targetRoute?: string) => {
      const targetKey = normalizeTargetRoute(targetRoute);
      pendingIntentRef.current = { intent: 'portal', targetPath: targetKey };
      setIntentImmediate('portal');
      setViewModeState('district');
      // Keep AdaptiveWorkspaceHost hidden until PortalTransitionController reaches 'open'
      setWorkspaceModeState('explore');
      setHoveredEntity(null);
    },
    [normalizeTargetRoute, setIntentImmediate],
  );

  const completePortalOpen = useCallback(() => {
    pendingIntentRef.current = null;
    const nextWorkspace: WorkspaceCompositionMode =
      workspaceModeRef.current === 'focused' ? 'focused' : 'destination';
    setIntentImmediate('portal');
    setViewModeState('district');
    setWorkspaceModeState(nextWorkspace);
    setHoveredEntity(null);
    patchCurrentHistoryEntry({
      workspaceMode: nextWorkspace,
      viewMode: 'district',
      intent: 'portal',
    });
  }, [patchCurrentHistoryEntry, setIntentImmediate]);

  const cancelPortalToWorld = useCallback(() => {
    // Do not allow a stale portal cancellation to overwrite a newer non-portal navigation intent
    if (pendingIntentRef.current && pendingIntentRef.current.intent !== 'portal') {
      return;
    }
    pendingIntentRef.current = null;
    setIntentImmediate('world-travel');
    setViewModeState(location.isHome ? 'overview' : 'district');
    setWorkspaceModeState('explore');
    patchCurrentHistoryEntry({
      workspaceMode: 'explore',
      viewMode: location.isHome ? 'overview' : 'district',
      intent: 'world-travel',
    });
  }, [location.isHome, patchCurrentHistoryEntry, setIntentImmediate]);

  const beginInAppNavigation = useCallback(
    (targetRoute?: string) => {
      const targetKey = normalizeTargetRoute(targetRoute);
      cancelPortalIfCompeting(targetKey);
      if (targetKey === '/') {
        resetArrivalForHomeReturn();
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: { districtId: 'central-nexus', intentAlreadySet: true },
          }),
        );
        const isSameRoute = location.isHome;
        pendingIntentRef.current = isSameRoute ? null : { intent: 'world-travel', targetPath: '/' };
        setIntentImmediate('world-travel');
        setViewModeState('overview');
        setWorkspaceModeState('explore');
        setHoveredEntity(null);
        if (isSameRoute) {
          patchCurrentHistoryEntry({
            workspaceMode: 'explore',
            viewMode: 'overview',
            intent: 'world-travel',
          });
        }
        return;
      }
      const isSameRoute =
        !targetKey || matchesPendingIntentTarget(targetKey, location.routeKey, location.pathname);
      const nextWorkspace: WorkspaceCompositionMode =
        workspaceModeRef.current === 'focused' ? 'focused' : 'destination';
      pendingIntentRef.current = isSameRoute ? null : { intent: 'in-app', targetPath: targetKey };
      setIntentImmediate('in-app');
      setViewModeState('district');
      setWorkspaceModeState(nextWorkspace);
      setHoveredEntity(null);
      if (isSameRoute) {
        patchCurrentHistoryEntry({
          workspaceMode: nextWorkspace,
          viewMode: 'district',
          intent: 'in-app',
        });
      }
    },
    [cancelPortalIfCompeting, location.isHome, location.pathname, location.routeKey, normalizeTargetRoute, patchCurrentHistoryEntry, setIntentImmediate],
  );

  // Authoritative global bridge for arrival/orientation/transit/home-roam events so
  // LandingPage rehydrates synchronously even if events fired before it mounted.
  useEffect(() => {
    const onOrientation = (e: Event) => {
      const detail = (e as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (detail) publishArrivalOrientation(detail);
    };
    const onTransit = (e: Event) => {
      const detail = (e as CustomEvent<TransitJourneySnapshot>).detail;
      publishArrivalTransit(detail ?? null);
    };
    const onHomeRoam = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active);
      publishArrivalHomeRoam(active);
    };
    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onTransit);
    window.addEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    return () => {
      window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onTransit);
      window.removeEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    };
  }, []);

  // Track physical world travel events deterministically (no timers; POP/PUSH/REPLACE comes from React Router)
  useEffect(() => {
    const onRoomTravel = (e: Event) => {
      const detail = (e as CustomEvent<{
        roomId?: string;
        route?: string;
        preserveWorkspace?: boolean;
        intentAlreadySet?: boolean;
      }>).detail;
      if (detail?.preserveWorkspace || detail?.intentAlreadySet) return;
      const room = detail?.roomId ? getEndpointRoomByRoomId(detail.roomId) : undefined;
      const concreteRoute =
        detail?.route && !isDynamicRouteTemplate(detail.route)
          ? detail.route
          : room && !isDynamicRouteTemplate(room.route)
            ? room.route
            : undefined;
      beginWorldTravel(concreteRoute);
    };
    const onMasterplanTravel = (e: Event) => {
      const detail = (e as CustomEvent<{ intentAlreadySet?: boolean } | undefined>).detail;
      if (detail?.intentAlreadySet) return;
      beginWorldTravel();
    };
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
    return () => {
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, onMasterplanTravel);
    };
  }, [beginWorldTravel]);

  // Sync spatial composition, browser-history ledger, and deterministic transition state on every route/query commit
  useEffect(() => {
    const prevLoc = prevLocationRef.current;
    prevLocationRef.current = location;
    const isInitialLoad = prevLoc === null;
    const isPop = !isInitialLoad && navigationType === 'POP';

    const plan = buildSpatialTransitionPlan(prevLoc, location, {
      reducedMotion: capabilities.reducedMotion,
    });
    setTransitionState(plan);

    const browserIdx = readBrowserHistoryIdx(
      typeof window !== 'undefined' ? window.history.state : null,
    );
    let entryIdx: number;
    if (browserIdx !== null) {
      entryIdx = browserIdx;
    } else if (isInitialLoad) {
      entryIdx = fallbackHistoryIdxRef.current;
    } else if (navigationType === 'PUSH') {
      entryIdx = fallbackHistoryIdxRef.current + 1;
    } else if (isPop) {
      entryIdx = Math.max(0, fallbackHistoryIdxRef.current - 1);
    } else {
      entryIdx = fallbackHistoryIdxRef.current;
    }
    fallbackHistoryIdxRef.current = entryIdx;

    const pending = pendingIntentRef.current;
    const portalSnap = portalTransitionController.getSnapshot();
    const browserHistoryKey = readBrowserHistoryKey(
      typeof window !== 'undefined' ? window.history.state : null,
    );
    const existingSlot = isPop || isInitialLoad
      ? spatialHistoryRef.current.entries.find(
          (e) =>
            e.idx === entryIdx &&
            normalizeRouteKey(e.route) === normalizeRouteKey(location.routeKey) &&
            !(e.historyKey && browserHistoryKey && e.historyKey !== browserHistoryKey),
        ) ?? null
      : null;

    let effectiveIntent: NavigationIntent;
    let nextViewMode: WorldViewMode;
    let nextWorkspaceMode: WorkspaceCompositionMode;

    if (location.isHome) {
      // A route can return home through browser Back/Forward or an external route
      // link without calling beginWorldTravel('/'). Reconcile the physical player
      // and arrival store as well as the URL, unless an explicit home action already
      // dispatched the same plaza travel before navigation.
      const explicitHomeTravelAlreadyIssued = Boolean(
        pending?.intent === 'world-travel' &&
        matchesPendingIntentTarget(pending.targetPath, location.routeKey, location.pathname),
      );
      if (prevLoc && !prevLoc.isHome && !explicitHomeTravelAlreadyIssued) {
        resetArrivalForHomeReturn();
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }),
        );
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: { districtId: 'central-nexus', intentAlreadySet: true },
          }),
        );
      }
      pendingIntentRef.current = null;
      effectiveIntent = 'world-travel';
      nextViewMode = 'overview';
      nextWorkspaceMode = 'explore';
    } else if ((isPop || isInitialLoad) && existingSlot) {
      // Reload and browser Back/Forward restore the exact saved spatial state for this
      // browser-history slot without pushing the exited route onto any stack.
      pendingIntentRef.current = null;
      nextViewMode = existingSlot.viewMode;
      nextWorkspaceMode = existingSlot.workspaceMode;
      effectiveIntent =
        existingSlot.intent === 'portal'
          ? existingSlot.workspaceMode === 'explore'
            ? 'world-travel'
            : 'direct'
          : existingSlot.intent;
    } else {
      if (
        pending &&
        matchesPendingIntentTarget(pending.targetPath, location.routeKey, location.pathname)
      ) {
        effectiveIntent = pending.intent;
        pendingIntentRef.current = null;
      } else if (
        portalTransitionController.isActive() &&
        portalTransitionController.matchesExpectedNavigation(location.pathname, location.search)
      ) {
        effectiveIntent = 'portal';
        pendingIntentRef.current = null;
      } else if (isPop || isInitialLoad) {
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

      const decision = resolveNavigationDecision({
        pathname: location.pathname,
        search: location.search,
        intent: effectiveIntent,
        previousWorkspaceMode: workspaceModeRef.current,
        portalState: portalSnap.state,
        isInitialLoad,
        hudHidden: hudHiddenRef.current,
      });
      effectiveIntent = decision.transitionIntent;
      nextViewMode = decision.viewMode;
      nextWorkspaceMode = decision.workspaceMode;
    }

    const candidateEntry: SpatialHistoryEntry = {
      idx: entryIdx,
      historyKey: browserHistoryKey ?? undefined,
      route: location.routeKey,
      pathname: location.pathname,
      search: location.search,
      districtId: location.appDistrictId,
      masterplanDistrictId: location.districtId,
      buildingId: location.buildingId,
      roomId: location.roomId,
      label: existingSlot ? existingSlot.label : buildSpatialHistoryLabel(location),
      workspaceMode: nextWorkspaceMode,
      viewMode: nextViewMode,
      intent: effectiveIntent,
    };

    const { state: nextHistoryState } = applyNavigationToHistory(
      spatialHistoryRef.current,
      candidateEntry,
      isInitialLoad ? 'REPLACE' : navigationType,
    );
    spatialHistoryRef.current = nextHistoryState;
    setSpatialHistory(nextHistoryState);

    setIntentImmediate(effectiveIntent);
    setViewModeState(nextViewMode);
    setWorkspaceModeState(nextWorkspaceMode);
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
  }, [location, navigationType, emitWorldEvent, capabilities.reducedMotion, setIntentImmediate]);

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
      const nextView: WorldViewMode = activeDistrict === 'home' ? 'overview' : 'district';
      setViewModeState(nextView);
      if (activeDistrict === 'home' || mode === 'explore') {
        pendingIntentRef.current = null;
        setIntentImmediate('world-travel');
        setWorkspaceModeState('explore');
        patchCurrentHistoryEntry({
          workspaceMode: 'explore',
          viewMode: nextView,
          intent: 'world-travel',
        });
      } else {
        const nextIntent: NavigationIntent =
          navigationIntentRef.current === 'world-travel' ? 'in-app' : navigationIntentRef.current;
        if (nextIntent !== navigationIntentRef.current) {
          setIntentImmediate(nextIntent);
        }
        setWorkspaceModeState(mode);
        patchCurrentHistoryEntry({
          workspaceMode: mode,
          viewMode: nextView,
          intent: nextIntent,
        });
      }
      setHoveredEntity(null);
    },
    [activeDistrict, patchCurrentHistoryEntry, setIntentImmediate],
  );

  const setPanelOpen = useCallback(
    (open: boolean) => {
      const nextWorkspace: WorkspaceCompositionMode =
        activeDistrict === 'home' || !open ? 'explore' : 'destination';
      setViewModeState('district');
      setWorkspaceModeState(nextWorkspace);
      patchCurrentHistoryEntry({
        workspaceMode: nextWorkspace,
        viewMode: 'district',
      });
    },
    [activeDistrict, patchCurrentHistoryEntry],
  );

  const setViewMode = useCallback(
    (mode: WorldViewMode) => {
      setViewModeState(mode);
      if (mode === 'explore') {
        setWorkspaceModeState('explore');
        patchCurrentHistoryEntry({ viewMode: mode, workspaceMode: 'explore' });
      } else if (mode === 'district' && activeDistrict !== 'home') {
        const nextWorkspace = workspaceModeRef.current === 'explore' ? 'destination' : workspaceModeRef.current;
        setWorkspaceModeState(nextWorkspace);
        patchCurrentHistoryEntry({ viewMode: mode, workspaceMode: nextWorkspace });
      } else {
        patchCurrentHistoryEntry({ viewMode: mode });
      }
    },
    [activeDistrict, patchCurrentHistoryEntry],
  );

  const enterFocusedWorkspace = useCallback(() => {
    if (activeDistrict === 'home') return;
    setViewModeState('district');
    setWorkspaceModeState('focused');
    setHoveredEntity(null);
    patchCurrentHistoryEntry({ viewMode: 'district', workspaceMode: 'focused' });
  }, [activeDistrict, patchCurrentHistoryEntry]);

  const exitFocusedWorkspace = useCallback(() => {
    if (activeDistrict === 'home') return;
    setViewModeState('district');
    setWorkspaceModeState('destination');
    patchCurrentHistoryEntry({ viewMode: 'district', workspaceMode: 'destination' });
  }, [activeDistrict, patchCurrentHistoryEntry]);

  const toggleFocusedWorkspace = useCallback(() => {
    if (activeDistrict === 'home') return;
    const nextWorkspace: WorkspaceCompositionMode =
      workspaceModeRef.current === 'focused' ? 'destination' : 'focused';
    setViewModeState('district');
    setWorkspaceModeState(nextWorkspace);
    patchCurrentHistoryEntry({ viewMode: 'district', workspaceMode: nextWorkspace });
  }, [activeDistrict, patchCurrentHistoryEntry]);

  const enterWorld = useCallback(() => {
    const portalSnap = portalTransitionController.getSnapshot();
    const action = resolveEnterWorldAction({
      isHome: location.isHome,
      currentRouteKey: location.routeKey,
      viewMode: viewModeRef.current,
      workspaceMode: workspaceModeRef.current,
      portalState: portalSnap.state,
      hudHidden,
    });

    if (action.preservedWorkRoute) {
      setLastWorkRoute(action.preservedWorkRoute);
      writeLastWorkRouteToStorage(action.preservedWorkRoute);
    }
    if (action.preservedWorkspaceMode) {
      lastWorkWorkspaceModeRef.current = action.preservedWorkspaceMode;
    }

    setHudHidden(false);
    setShortcutsOpen(false);
    setHoveredEntity(null);

    if (action.kind === 'close-portal') {
      portalTransitionController.beginClose();
      return;
    }
    if (action.kind === 'cancel-portal') {
      portalTransitionController.cancel('escape');
      return;
    }

    pendingIntentRef.current = null;
    updateRenderSettings({ cameraMode: 'third-person' });
    setIntentImmediate('world-travel');
    setViewModeState(action.nextViewMode);
    setWorkspaceModeState('explore');
    patchCurrentHistoryEntry({
      viewMode: action.nextViewMode,
      workspaceMode: 'explore',
      intent: 'world-travel',
    });
  }, [hudHidden, location.isHome, location.routeKey, patchCurrentHistoryEntry, setIntentImmediate, updateRenderSettings]);

  const openWork = useCallback(() => {
    const action = resolveOpenWorkAction({
      isHome: location.isHome,
      currentRouteKey: location.routeKey,
      viewMode: viewModeRef.current,
      workspaceMode: workspaceModeRef.current,
      hudHidden,
      lastWorkRoute,
      lastWorkWorkspaceMode: lastWorkWorkspaceModeRef.current,
    });

    setHudHidden(false);
    setShortcutsOpen(false);
    setHoveredEntity(null);

    if (action.kind === 'navigate-work-route' && action.targetRoute) {
      if (portalTransitionController.isActive() || portalTransitionController.isOpen()) {
        portalTransitionController.cancel('external-navigation');
      }
      resetArrivalForHomeReturn();
      window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
      pendingIntentRef.current = { intent: 'in-app', targetPath: action.targetRoute };
      setIntentImmediate('in-app');
      setViewModeState(action.nextViewMode);
      setWorkspaceModeState(action.nextWorkspaceMode);
      navigate(action.targetRoute);
      return;
    }

    if (action.kind === 'already-work') {
      return;
    }

    pendingIntentRef.current = null;
    setIntentImmediate('in-app');
    setViewModeState(action.nextViewMode);
    setWorkspaceModeState(action.nextWorkspaceMode);
    patchCurrentHistoryEntry({
      viewMode: action.nextViewMode,
      workspaceMode: action.nextWorkspaceMode,
      intent: 'in-app',
    });
  }, [
    hudHidden,
    lastWorkRoute,
    location.isHome,
    location.routeKey,
    navigate,
    patchCurrentHistoryEntry,
    setIntentImmediate,
  ]);

  const togglePanel = useCallback(() => {
    if (activeDistrict === 'home') return;
    const nextWorkspace: WorkspaceCompositionMode =
      workspaceModeRef.current === 'explore' ? 'destination' : 'explore';
    setViewModeState('district');
    setWorkspaceModeState(nextWorkspace);
    patchCurrentHistoryEntry({ viewMode: 'district', workspaceMode: nextWorkspace });
  }, [activeDistrict, patchCurrentHistoryEntry]);

  const toggleOverview = useCallback(() => {
    const nextView: WorldViewMode = viewModeRef.current === 'overview' ? 'district' : 'overview';
    setViewModeState(nextView);
    if (nextView === 'district' && activeDistrict !== 'home') {
      const nextWorkspace = workspaceModeRef.current === 'explore' ? 'destination' : workspaceModeRef.current;
      setWorkspaceModeState(nextWorkspace);
      patchCurrentHistoryEntry({ viewMode: nextView, workspaceMode: nextWorkspace });
    } else {
      patchCurrentHistoryEntry({ viewMode: nextView });
    }
  }, [activeDistrict, patchCurrentHistoryEntry]);

  const toggleExplore = useCallback(() => {
    const nextWorkspace: WorkspaceCompositionMode =
      activeDistrict === 'home'
        ? 'explore'
        : workspaceModeRef.current === 'explore'
          ? 'destination'
          : 'explore';
    setViewModeState('district');
    setWorkspaceModeState(nextWorkspace);
    patchCurrentHistoryEntry({ viewMode: 'district', workspaceMode: nextWorkspace });
  }, [activeDistrict, patchCurrentHistoryEntry]);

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
      if (normalizeRouteKey(`${pathname}${search}`) === normalizeRouteKey(targetRoute)) {
        setCameraResetSeq((n) => n + 1);
      } else {
        navigate(targetRoute);
      }
    },
    [beginInAppNavigation, beginWorldTravel, history.recentProjects, navigate, pathname, projects, search, user?.username],
  );

  const enterOverview = useCallback(() => {
    setHudHidden(false);
    setShortcutsOpen(false);
    setViewModeState('overview');
  }, []);

  const returnToHub = useCallback(() => {
    setHudHidden(false);
    setShortcutsOpen(false);
    resetArrivalForHomeReturn();
    window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
    beginWorldTravel('/');
    if (normalizeRouteKey(pathname) === '/') {
      setCameraResetSeq((n) => n + 1);
    } else {
      navigate('/');
    }
  }, [beginWorldTravel, navigate, pathname]);

  const returnToPreviousContext = useCallback(() => {
    const target = getPreviousSpatialContext(spatialHistoryRef.current);
    if (!target) {
      returnToHub();
      return;
    }
    if (portalTransitionController.isActive() || portalTransitionController.isOpen()) {
      portalTransitionController.cancel('external-navigation');
    }
    pendingIntentRef.current = null;
    setHudHidden(false);
    setShortcutsOpen(false);
    // Navigate via real browser history delta so Back/Forward remain strictly unified
    // with zero duplicate pushed entries and zero competing return stack.
    navigate(target.delta);
  }, [navigate, returnToHub]);

  const requestCameraReset = useCallback(() => {
    setCameraResetSeq((n) => n + 1);
  }, []);

  const retryWorld3D = useCallback(() => {
    setWorldError(null);
    setWorldFallback(false);
    setWorldReady(false);
    setWorldRetrySeq((n) => n + 1);
  }, []);

  const worldLifecycle = useMemo<WorldLifecycleState>(
    () =>
      deriveWorldLifecycle({
        full3DEligible: getCurrentWorldAvailability().full3DEligible,
        worldReady,
        worldFallback,
        worldError,
      }),
    [worldReady, worldFallback, worldError],
  );

  useEffect(() => {
    publishArrivalLifecycle(worldLifecycle, worldError);
  }, [worldLifecycle, worldError]);

  const isWorldActive = worldReady && !worldFallback && !worldError;
  const experienceMode = useMemo(
    () =>
      resolveExperienceMode({
        isHome: location.isHome,
        viewMode,
        workspaceMode,
        hudHidden,
      }),
    [hudHidden, location.isHome, viewMode, workspaceMode],
  );
  const previousContext = useMemo(() => getPreviousSpatialContext(spatialHistory), [spatialHistory]);

  const value = useMemo<WorldContextValue>(
    () => ({
      location,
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
      experienceMode,
      lastWorkRoute,
      enterWorld,
      openWork,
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
      worldError,
      setWorldError,
      worldLifecycle,
      worldRetrySeq,
      retryWorld3D,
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
      experienceMode,
      lastWorkRoute,
      enterWorld,
      openWork,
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
      worldError,
      worldLifecycle,
      worldRetrySeq,
      retryWorld3D,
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

  const shellValue = useMemo<WorldShellContextValue>(
    () => ({
      location,
      navigationIntent,
      beginWorldTravel,
      travelToPhysicalDestination,
      beginPortalNavigation,
      completePortalOpen,
      cancelPortalToWorld,
      beginInAppNavigation,
      activeDistrict,
      viewMode,
      setViewMode,
      workspaceMode,
      setWorkspaceMode,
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
    }),
    [
      location,
      navigationIntent,
      beginWorldTravel,
      travelToPhysicalDestination,
      beginPortalNavigation,
      completePortalOpen,
      cancelPortalToWorld,
      beginInAppNavigation,
      activeDistrict,
      viewMode,
      setViewMode,
      workspaceMode,
      setWorkspaceMode,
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
    ],
  );

  const topBarValue = useMemo<WorldTopBarContextValue>(
    () => ({
      location,
      previousContext,
      returnToPreviousContext,
      recentProjects: history.recentProjects,
      beginInAppNavigation,
      beginWorldTravel,
      travelToPhysicalDestination,
      experienceMode,
      lastWorkRoute,
      enterWorld,
      openWork,
    }),
    [
      location,
      previousContext,
      returnToPreviousContext,
      history.recentProjects,
      beginInAppNavigation,
      beginWorldTravel,
      travelToPhysicalDestination,
      experienceMode,
      lastWorkRoute,
      enterWorld,
      openWork,
    ],
  );

  const landingValue = useMemo<WorldLandingContextValue>(
    () => ({
      recentProjects: history.recentProjects,
      lastWorkRoute,
      worldReady,
      worldFallback,
      worldError,
      retryWorld3D,
      travelToPhysicalDestination,
      beginInAppNavigation,
    }),
    [
      history.recentProjects,
      lastWorkRoute,
      worldReady,
      worldFallback,
      worldError,
      retryWorld3D,
      travelToPhysicalDestination,
      beginInAppNavigation,
    ],
  );

  const canvasValue = useMemo<WorldCanvasContextValue>(
    () => ({
      activeDistrict,
      viewMode,
      workspaceMode,
      panelOpen,
      hudHidden,
      flyToDistrict,
      worldReady,
      setWorldReady,
      setWorldFallback,
      setWorldError,
      worldRetrySeq,
      setHoveredEntity,
      projects,
      posts,
      cameraResetSeq,
      activeProjectTelemetry,
      selectedDiscoverSlug,
      lastWorldEvent,
      isProjectSanctuary,
      projectSanctuaryData,
      setSanctuarySelection,
      sanctuarySelection,
      sanctuaryEditing,
      sanctuaryLabelRefs,
      focusedTaskRegion,
      setFocusedTaskRegion,
      taskCourtFilter,
      taskRegionLabelRefs,
    }),
    [
      activeDistrict,
      viewMode,
      workspaceMode,
      panelOpen,
      hudHidden,
      flyToDistrict,
      worldReady,
      setWorldReady,
      setWorldFallback,
      setWorldError,
      worldRetrySeq,
      setHoveredEntity,
      projects,
      posts,
      cameraResetSeq,
      activeProjectTelemetry,
      selectedDiscoverSlug,
      lastWorldEvent,
      isProjectSanctuary,
      projectSanctuaryData,
      setSanctuarySelection,
      sanctuarySelection,
      sanctuaryEditing,
      sanctuaryLabelRefs,
      focusedTaskRegion,
      setFocusedTaskRegion,
      taskCourtFilter,
      taskRegionLabelRefs,
    ],
  );

  return (
    <WorldTransitionContext.Provider value={transitionState}>
      <WorldContext.Provider value={value}>
        <WorldShellContext.Provider value={shellValue}>
          <WorldTopBarContext.Provider value={topBarValue}>
            <WorldLandingContext.Provider value={landingValue}>
              <WorldCanvasContext.Provider value={canvasValue}>{children}</WorldCanvasContext.Provider>
            </WorldLandingContext.Provider>
          </WorldTopBarContext.Provider>
        </WorldShellContext.Provider>
      </WorldContext.Provider>
    </WorldTransitionContext.Provider>
  );
}

export function useWorldCanvas(): WorldCanvasContextValue {
  const ctx = useContext(WorldCanvasContext);
  if (!ctx) {
    throw new Error('useWorldCanvas must be used within WorldProvider');
  }
  return ctx;
}

export function useWorldLanding(): WorldLandingContextValue {
  const ctx = useContext(WorldLandingContext);
  if (!ctx) {
    throw new Error('useWorldLanding must be used within WorldProvider');
  }
  return ctx;
}

export function useWorldTopBar(): WorldTopBarContextValue {
  const ctx = useContext(WorldTopBarContext);
  if (!ctx) {
    throw new Error('useWorldTopBar must be used within WorldProvider');
  }
  return ctx;
}

export function useWorldShell(): WorldShellContextValue {
  const ctx = useContext(WorldShellContext);
  if (!ctx) {
    throw new Error('useWorldShell must be used within WorldProvider');
  }
  return ctx;
}

export function useWorld(): WorldContextValue {
  const ctx = useContext(WorldContext);
  if (!ctx) {
    throw new Error('useWorld must be used within WorldProvider');
  }
  return ctx;
}

export function useWorldTransition(): SpatialTransitionState {
  const state = useContext(WorldTransitionContext);
  if (!state) {
    throw new Error('useWorldTransition must be used within WorldProvider');
  }
  return state;
}

export function useOptionalWorld(): WorldContextValue | null {
  return useContext(WorldContext);
}
