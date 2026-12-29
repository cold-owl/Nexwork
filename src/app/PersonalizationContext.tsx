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
import { useAuth } from './AuthContext';
import { apiRequest } from '../services/api';
import {
  DEFAULT_PERSONALIZATION_PREFS,
  PERSONALIZATION_STORAGE_KEY,
  WORKSPACE_RESTORE_STORAGE_KEY,
  parsePersonalizationPrefs,
  parseWorkspaceRestoreSnapshot,
  sanitizePersonalizationPrefs,
  toggleFavoriteRoom,
  type NocturnePersonalizationPrefs,
  type WorkspaceRestoreSnapshot,
} from '../lib/nocturnePersonalization';

interface PersonalizationContextValue {
  prefs: NocturnePersonalizationPrefs;
  hydrated: boolean;
  workspaceSnapshot: WorkspaceRestoreSnapshot | null;
  updatePrefs: (patch: Partial<NocturnePersonalizationPrefs>) => void;
  toggleFavorite: (roomId: string) => void;
  isFavorite: (roomId: string) => boolean;
  dismissRecommendation: (recId: string) => void;
  clearDismissedRecommendations: () => void;
  resetPersonalization: () => void;
  recordWorkspaceRoute: (route: string, roomId: string | null) => void;
  recordProjectTab: (slug: string, tab: string) => void;
  recordDashboardFilter: (filter: string | null) => void;
}

const PersonalizationContext = createContext<PersonalizationContextValue | null>(null);

function readLocalPrefs(): NocturnePersonalizationPrefs {
  try {
    return parsePersonalizationPrefs(window.localStorage.getItem(PERSONALIZATION_STORAGE_KEY));
  } catch {
    return sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
  }
}

function writeLocalPrefs(next: NocturnePersonalizationPrefs): void {
  try {
    window.localStorage.setItem(PERSONALIZATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function readWorkspaceSnapshot(): WorkspaceRestoreSnapshot | null {
  try {
    return parseWorkspaceRestoreSnapshot(window.localStorage.getItem(WORKSPACE_RESTORE_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeWorkspaceSnapshot(next: WorkspaceRestoreSnapshot): void {
  try {
    window.localStorage.setItem(WORKSPACE_RESTORE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function PersonalizationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<NocturnePersonalizationPrefs>(() => readLocalPrefs());
  const [workspaceSnapshot, setWorkspaceSnapshot] = useState<WorkspaceRestoreSnapshot | null>(() =>
    readWorkspaceSnapshot(),
  );
  const [hydrated, setHydrated] = useState(false);
  const syncTimerRef = useRef<number | null>(null);
  const clearPendingServerSync = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // Apply density & reduced-motion preference attributes onto <html>
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = prefs.interfaceDensity;
    root.dataset.reducedMotionOverride = prefs.reducedMotionOverride;
  }, [prefs.interfaceDensity, prefs.reducedMotionOverride]);

  // Hydrate server-side preferences when signed in
  useEffect(() => {
    let cancelled = false;
    if (!user) {
      setHydrated(true);
      return;
    }
    apiRequest<{ preferences: NocturnePersonalizationPrefs }>('/api/users/me/personalization')
      .then((res) => {
        if (cancelled) return;
        const clean = sanitizePersonalizationPrefs(res.preferences);
        setPrefs(clean);
        writeLocalPrefs(clean);
      })
      .catch(() => {
        // Keep local preferences if offline or endpoint temporarily unavailable
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const scheduleServerSync = useCallback(
    (next: NocturnePersonalizationPrefs) => {
      if (!user) return;
      clearPendingServerSync();
      if (!user) return;
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        apiRequest('/api/users/me/personalization', {
          method: 'PATCH',
          body: JSON.stringify(next),
        }).catch(() => {
          // Non-blocking background sync
        });
      }, 280);
    },
    [user, clearPendingServerSync],
  );

  // Never let a queued preference update cross an account boundary or outlive this provider.
  useEffect(() => {
    return () => clearPendingServerSync();
  }, [clearPendingServerSync, user?.id]);

  const updatePrefs = useCallback(
    (patch: Partial<NocturnePersonalizationPrefs>) => {
      setPrefs((prev) => {
        const next = sanitizePersonalizationPrefs({ ...prev, ...patch });
        writeLocalPrefs(next);
        scheduleServerSync(next);
        return next;
      });
    },
    [scheduleServerSync],
  );

  const toggleFavorite = useCallback(
    (roomId: string) => {
      setPrefs((prev) => {
        const next = sanitizePersonalizationPrefs({
          ...prev,
          favoriteRoomIds: toggleFavoriteRoom(prev.favoriteRoomIds, roomId),
        });
        writeLocalPrefs(next);
        scheduleServerSync(next);
        return next;
      });
    },
    [scheduleServerSync],
  );

  const isFavorite = useCallback(
    (roomId: string) => prefs.favoriteRoomIds.includes(roomId),
    [prefs.favoriteRoomIds],
  );

  const dismissRecommendation = useCallback(
    (recId: string) => {
      setPrefs((prev) => {
        if (prev.dismissedRecommendationIds.includes(recId)) return prev;
        const next = sanitizePersonalizationPrefs({
          ...prev,
          dismissedRecommendationIds: [recId, ...prev.dismissedRecommendationIds].slice(0, 40),
        });
        writeLocalPrefs(next);
        scheduleServerSync(next);
        return next;
      });
    },
    [scheduleServerSync],
  );

  const clearDismissedRecommendations = useCallback(() => {
    updatePrefs({ dismissedRecommendationIds: [] });
  }, [updatePrefs]);

  const resetPersonalization = useCallback(() => {
    clearPendingServerSync();
    const clean = sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
    setPrefs(clean);
    writeLocalPrefs(clean);
    try {
      window.localStorage.removeItem(WORKSPACE_RESTORE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setWorkspaceSnapshot(null);
    if (user) {
      apiRequest('/api/users/me/personalization', { method: 'DELETE' }).catch(() => {
        // Non-blocking reset
      });
    }
  }, [user, clearPendingServerSync]);

  const recordWorkspaceRoute = useCallback((route: string, roomId: string | null) => {
    if (!route.startsWith('/') || route.startsWith('//')) return;
    if (route === '/login' || route === '/register' || route === '/forgot-password' || route === '/reset-password') {
      return;
    }
    setWorkspaceSnapshot((prev) => {
      const next: WorkspaceRestoreSnapshot = {
        lastRoute: route.slice(0, 240),
        lastRoomId: roomId,
        projectTabs: prev?.projectTabs ?? {},
        dashboardStatusFilter: prev?.dashboardStatusFilter ?? null,
        updatedAt: new Date().toISOString(),
      };
      writeWorkspaceSnapshot(next);
      return next;
    });
  }, []);

  const recordProjectTab = useCallback((slug: string, tab: string) => {
    if (!slug || !/^[a-z0-9_-]{1,64}$/i.test(tab)) return;
    setWorkspaceSnapshot((prev) => {
      const next: WorkspaceRestoreSnapshot = {
        lastRoute: prev?.lastRoute ?? `/projects/${encodeURIComponent(slug)}`,
        lastRoomId: prev?.lastRoomId ?? null,
        projectTabs: { ...(prev?.projectTabs ?? {}), [slug.slice(0, 120)]: tab },
        dashboardStatusFilter: prev?.dashboardStatusFilter ?? null,
        updatedAt: new Date().toISOString(),
      };
      writeWorkspaceSnapshot(next);
      return next;
    });
  }, []);

  const recordDashboardFilter = useCallback((filter: string | null) => {
    setWorkspaceSnapshot((prev) => {
      const next: WorkspaceRestoreSnapshot = {
        lastRoute: prev?.lastRoute ?? '/dashboard',
        lastRoomId: prev?.lastRoomId ?? null,
        projectTabs: prev?.projectTabs ?? {},
        dashboardStatusFilter: filter && /^[a-z_]{1,24}$/.test(filter) ? filter : null,
        updatedAt: new Date().toISOString(),
      };
      writeWorkspaceSnapshot(next);
      return next;
    });
  }, []);

  // Broadcast prefs changes for Three.js canvas loop without React prop-drilling at 60Hz
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('nocturne:personalization-change', { detail: prefsRef.current }));
  }, [prefs]);

  const value = useMemo<PersonalizationContextValue>(
    () => ({
      prefs,
      hydrated,
      workspaceSnapshot,
      updatePrefs,
      toggleFavorite,
      isFavorite,
      dismissRecommendation,
      clearDismissedRecommendations,
      resetPersonalization,
      recordWorkspaceRoute,
      recordProjectTab,
      recordDashboardFilter,
    }),
    [
      prefs,
      hydrated,
      workspaceSnapshot,
      updatePrefs,
      toggleFavorite,
      isFavorite,
      dismissRecommendation,
      clearDismissedRecommendations,
      resetPersonalization,
      recordWorkspaceRoute,
      recordProjectTab,
      recordDashboardFilter,
    ],
  );

  return (
    <PersonalizationContext.Provider value={value}>{children}</PersonalizationContext.Provider>
  );
}

export function usePersonalization(): PersonalizationContextValue {
  const ctx = useContext(PersonalizationContext);
  if (!ctx) {
    throw new Error('usePersonalization must be used within PersonalizationProvider');
  }
  return ctx;
}
