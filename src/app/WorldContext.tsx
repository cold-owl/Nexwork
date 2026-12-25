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
import type { CommunityPost, ProjectSummary } from '../types/domain';
import {
  getDistrictById,
  getDistrictForRoute,
  type WorldDistrictId,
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
  cameraResetSeq: number;
  requestCameraReset: () => void;
}

const WorldContext = createContext<WorldContextValue | null>(null);

export function WorldProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const activeDistrict = useMemo(() => getDistrictForRoute(pathname), [pathname]);

  const [viewMode, setViewModeState] = useState<WorldViewMode>('district');
  const [panelOpen, setPanelOpen] = useState<boolean>(() => getDistrictForRoute(pathname) !== 'home');
  const [hudHidden, setHudHidden] = useState(false);
  const [worldReady, setWorldReady] = useState(false);
  const [worldFallback, setWorldFallback] = useState(false);
  const [hoveredEntity, setHoveredEntity] = useState<WorldHoveredEntity | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [cameraResetSeq, setCameraResetSeq] = useState(0);

  // Sync panel state cleanly when navigating via real links or browser history
  useEffect(() => {
    setViewModeState('district');
    setPanelOpen(activeDistrict !== 'home');
  }, [pathname, activeDistrict]);

  // Fetch real live ecosystem records once for spatial monoliths & network lattice
  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ projects: ProjectSummary[] }>('/api/projects').catch(() => ({ projects: [] as ProjectSummary[] })),
      apiRequest<{ posts: CommunityPost[] }>('/api/community').catch(() => ({ posts: [] as CommunityPost[] })),
    ]).then(([projRes, postRes]) => {
      if (!active) return;
      if (Array.isArray(projRes.projects)) setProjects(projRes.projects);
      if (Array.isArray(postRes.posts)) setPosts(postRes.posts);
    });
    return () => {
      active = false;
    };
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

  const flyToDistrict = useCallback(
    (id: WorldDistrictId, options?: { openPanel?: boolean; routeOverride?: string }) => {
      const district = getDistrictById(id);
      const targetRoute = options?.routeOverride ?? district.route;
      setHudHidden(false);
      setViewModeState('district');
      const shouldOpen = options?.openPanel ?? id !== 'home';
      if (pathname === targetRoute) {
        setPanelOpen(shouldOpen);
        setCameraResetSeq((n) => n + 1);
      } else {
        navigate(targetRoute);
        // Ensure explicit panel intent overrides route-change default on same tick after navigation
        window.setTimeout(() => setPanelOpen(shouldOpen), 0);
      }
    },
    [navigate, pathname],
  );

  const enterOverview = useCallback(() => {
    setHudHidden(false);
    setViewModeState('overview');
    setPanelOpen(false);
  }, []);

  const returnToHub = useCallback(() => {
    setHudHidden(false);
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
      flyToDistrict,
      enterOverview,
      returnToHub,
      worldReady,
      worldFallback,
      isWorldActive,
      hoveredEntity,
      projects,
      posts,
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
