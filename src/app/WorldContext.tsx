import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from './AuthContext';
import type { CommunityPost, ProjectSummary } from '../types/domain';
import {
  WORLD_HISTORY_STORAGE_KEY,
  getDistrictForRoute,
  parseRecentWorldHistory,
  recordRecentDistrict,
  recordRecentProject,
  resolveDistrictRoute,
  type RecentProjectItem,
  type WorldDistrictId,
  type WorldHistoryState,
  type WorldViewMode,
} from '../lib/spatialWorld';

export interface ProjectedDistrictLabel {
  id: WorldDistrictId;
  x: number;
  y: number;
  visible: boolean;
  distance: number;
}

export interface WorldHoveredEntity {
  kind: 'district' | 'project' | 'community';
  id: string;
  label: string;
  subtitle: string;
  route: string;
  x: number;
  y: number;
}

export type WorldDataStatus = 'loading' | 'ready' | 'error';

interface WorldContextValue {
  activeDistrict: WorldDistrictId;
  viewMode: WorldViewMode;
  setViewMode: (mode: WorldViewMode) => void;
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
  flyToDistrict: (id: WorldDistrictId, options?: { openPanel?: boolean; routeOverride?: string }) => void;
  enterOverview: () => void;
  returnToHub: () => void;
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
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const activeDistrict = useMemo(() => getDistrictForRoute(pathname), [pathname]);

  const [viewMode, setViewModeState] = useState<WorldViewMode>('district');
  const [panelOpen, setPanelOpen] = useState<boolean>(() => getDistrictForRoute(pathname) !== 'home');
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

  // Sync panel state cleanly when navigating via real links or browser history
  useEffect(() => {
    setViewModeState('district');
    setPanelOpen(activeDistrict !== 'home');
    setHoveredEntity(null);
  }, [pathname, activeDistrict]);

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
    const displayName = found?.name ?? rawSlug.replaceAll('-', ' ');
    setHistory((prev) => {
      if (prev.recentProjects[0]?.slug === rawSlug && prev.recentProjects[0]?.name === displayName) {
        return prev;
      }
      const next = recordRecentProject(prev, { slug: rawSlug, name: displayName });
      writeHistoryToStorage(next);
      return next;
    });
  }, [pathname, projects]);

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

  const setViewMode = useCallback((mode: WorldViewMode) => {
    setViewModeState(mode);
    if (mode === 'overview' || mode === 'explore') {
      setPanelOpen(false);
    }
  }, []);

  const togglePanel = useCallback(() => {
    setViewModeState('district');
    setPanelOpen((prev) => !prev);
  }, []);

  const toggleOverview = useCallback(() => {
    setViewModeState((prev) => {
      const next = prev === 'overview' ? 'district' : 'overview';
      if (next === 'overview') {
        setPanelOpen(false);
      } else if (activeDistrict !== 'home') {
        setPanelOpen(true);
      }
      return next;
    });
  }, [activeDistrict]);

  const toggleExplore = useCallback(() => {
    setViewModeState((prev) => {
      const next = prev === 'explore' ? 'district' : 'explore';
      if (next === 'explore') {
        setPanelOpen(false);
      } else if (activeDistrict !== 'home') {
        setPanelOpen(true);
      }
      return next;
    });
  }, [activeDistrict]);

  const toggleHudHidden = useCallback(() => {
    setHudHidden((prev) => !prev);
  }, []);

  const toggleShortcuts = useCallback(() => {
    setShortcutsOpen((prev) => !prev);
  }, []);

  const flyToDistrict = useCallback(
    (id: WorldDistrictId, options?: { openPanel?: boolean; routeOverride?: string }) => {
      const targetRoute =
        options?.routeOverride ??
        resolveDistrictRoute(id, {
          username: user?.username ?? null,
          recentProjectSlug: history.recentProjects[0]?.slug ?? null,
          firstProjectSlug: projects[0]?.slug ?? null,
        });
      setHudHidden(false);
      setShortcutsOpen(false);
      setViewModeState('district');
      const shouldOpen = options?.openPanel ?? id !== 'home';
      if (pathname === targetRoute) {
        setPanelOpen(shouldOpen);
        setCameraResetSeq((n) => n + 1);
      } else {
        navigate(targetRoute);
        window.setTimeout(() => setPanelOpen(shouldOpen), 0);
      }
    },
    [history.recentProjects, navigate, pathname, projects, user?.username],
  );

  const enterOverview = useCallback(() => {
    setHudHidden(false);
    setShortcutsOpen(false);
    setViewModeState('overview');
    setPanelOpen(false);
  }, []);

  const returnToHub = useCallback(() => {
    setHudHidden(false);
    setShortcutsOpen(false);
    setViewModeState('district');
    setPanelOpen(false);
    if (pathname === '/') {
      setCameraResetSeq((n) => n + 1);
    } else {
      navigate('/');
    }
  }, [navigate, pathname]);

  const requestCameraReset = useCallback(() => {
    setCameraResetSeq((n) => n + 1);
  }, []);

  const isWorldActive = worldReady && !worldFallback;

  const value = useMemo<WorldContextValue>(
    () => ({
      activeDistrict,
      viewMode,
      setViewMode,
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
    }),
    [
      activeDistrict,
      viewMode,
      setViewMode,
      panelOpen,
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
