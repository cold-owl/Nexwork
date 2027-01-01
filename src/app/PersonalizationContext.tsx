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
  getPersonalizationStorageKey,
  getWorkspaceRestoreStorageKey,
  parsePersonalizationPrefs,
  parseWorkspaceRestoreSnapshot,
  sanitizePersonalizationPrefs,
  sanitizePersonalizationPrefsPatch,
  toggleFavoriteRoom,
  type NocturnePersonalizationPrefs,
  type WorkspaceRestoreSnapshot,
} from '../lib/nocturnePersonalization';

interface PersonalizationContextValue {
  prefs: NocturnePersonalizationPrefs;
  hydrated: boolean;
  workspaceSnapshot: WorkspaceRestoreSnapshot | null;
  updatePrefs: (patch: Partial<NocturnePersonalizationPrefs>) => void;
  savePrefs: (patch: Partial<NocturnePersonalizationPrefs>) => Promise<{ ok: boolean; error?: string }>;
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
type PersonalizationShellContextValue = Pick<PersonalizationContextValue, 'recordWorkspaceRoute'>;
const PersonalizationShellContext = createContext<PersonalizationShellContextValue | null>(null);
type PersonalizationTopBarContextValue = Pick<
  PersonalizationContextValue,
  'prefs' | 'isFavorite' | 'toggleFavorite'
>;
const PersonalizationTopBarContext = createContext<PersonalizationTopBarContextValue | null>(null);
type WorldCanvasPersonalization = Pick<
  NocturnePersonalizationPrefs,
  'avatarColorHex' | 'avatarAppearance' | 'vehicleAppearance' | 'vehicleSpeedEffects' | 'reducedMotionOverride'
>;
const WorldCanvasPersonalizationContext = createContext<WorldCanvasPersonalization | null>(null);

function readLocalPrefs(userId?: string | null): NocturnePersonalizationPrefs {
  try {
    return parsePersonalizationPrefs(window.localStorage.getItem(getPersonalizationStorageKey(userId)));
  } catch {
    return sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
  }
}

function writeLocalPrefs(next: NocturnePersonalizationPrefs, userId?: string | null): void {
  try {
    window.localStorage.setItem(getPersonalizationStorageKey(userId), JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function readWorkspaceSnapshot(userId?: string | null): WorkspaceRestoreSnapshot | null {
  try {
    return parseWorkspaceRestoreSnapshot(window.localStorage.getItem(getWorkspaceRestoreStorageKey(userId)));
  } catch {
    return null;
  }
}

function writeWorkspaceSnapshot(next: WorkspaceRestoreSnapshot, userId?: string | null): void {
  try {
    window.localStorage.setItem(getWorkspaceRestoreStorageKey(userId), JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function PersonalizationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [prefs, setPrefs] = useState<NocturnePersonalizationPrefs>(() => readLocalPrefs(userId));
  const [workspaceSnapshot, setWorkspaceSnapshot] = useState<WorkspaceRestoreSnapshot | null>(() =>
    readWorkspaceSnapshot(userId),
  );
  const [ownerUserId, setOwnerUserId] = useState<string | null>(userId);
  const [hydrated, setHydrated] = useState(false);
  // During an account transition, never expose the previous account's settings to UI/realtime.
  const activePrefs = ownerUserId === userId ? prefs : sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
  const activeWorkspaceSnapshot = ownerUserId === userId ? workspaceSnapshot : null;
  const syncTimerRef = useRef<number | null>(null);
  const pendingServerPatchRef = useRef<Partial<NocturnePersonalizationPrefs>>({});
  const clearPendingServerSync = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    pendingServerPatchRef.current = {};
  }, []);
  const prefsRef = useRef(activePrefs);
  prefsRef.current = activePrefs;

  // Apply density & reduced-motion preference attributes onto <html>
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = activePrefs.interfaceDensity;
    root.dataset.reducedMotionOverride = activePrefs.reducedMotionOverride;
  }, [activePrefs.interfaceDensity, activePrefs.reducedMotionOverride]);

  // Load only the current account's local cache, then reconcile it with its D1 record.
  useEffect(() => {
    let cancelled = false;
    clearPendingServerSync();
    setOwnerUserId(userId);
    setPrefs(readLocalPrefs(userId));
    setWorkspaceSnapshot(readWorkspaceSnapshot(userId));
    setHydrated(!userId);

    if (!userId) {
      return () => {
        cancelled = true;
      };
    }

    apiRequest<{ preferences: NocturnePersonalizationPrefs }>('/api/users/me/personalization')
      .then((res) => {
        if (cancelled) return;
        const clean = sanitizePersonalizationPrefs(res.preferences);
        setPrefs(clean);
        writeLocalPrefs(clean, userId);
      })
      .catch(() => {
        // Keep only this account's local cache if offline or endpoint temporarily unavailable.
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, clearPendingServerSync]);

  const scheduleServerSync = useCallback(
    (patch: Partial<NocturnePersonalizationPrefs>) => {
      if (Object.keys(patch).length === 0) return;
      if (!user || ownerUserId !== userId || !hydrated) {
        clearPendingServerSync();
        return;
      }

      // Coalesce rapid changes without dropping updates to different preference fields.
      pendingServerPatchRef.current = { ...pendingServerPatchRef.current, ...patch };
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        const queuedPatch = pendingServerPatchRef.current;
        pendingServerPatchRef.current = {};
        if (Object.keys(queuedPatch).length === 0) return;
        apiRequest('/api/users/me/personalization', {
          method: 'PATCH',
          body: JSON.stringify(queuedPatch),
        }).catch(() => {
          // Non-blocking background sync
        });
      }, 280);
    },
    [user, clearPendingServerSync, ownerUserId, userId, hydrated],
  );

  // Never let a queued preference update cross an account boundary or outlive this provider.
  useEffect(() => {
    return () => clearPendingServerSync();
  }, [clearPendingServerSync, user?.id]);

  const updatePrefs = useCallback(
    (patch: Partial<NocturnePersonalizationPrefs>) => {
      if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
      setPrefs((prev) => {
        const base = ownerUserId === userId ? prev : readLocalPrefs(userId);
        const clean = sanitizePersonalizationPrefs({ ...base, ...patch });
        writeLocalPrefs(clean, userId);
        scheduleServerSync(sanitizePersonalizationPrefsPatch(patch));
        return clean;
      });
    },
    [scheduleServerSync, ownerUserId, userId, hydrated],
  );

  const savePrefs = useCallback(
    async (patch: Partial<NocturnePersonalizationPrefs>): Promise<{ ok: boolean; error?: string }> => {
      if (ownerUserId !== userId || (userId !== null && !hydrated)) {
        return { ok: false, error: 'Profile preferences are still loading.' };
      }
      const sanitizedPatch = sanitizePersonalizationPrefsPatch(patch);
      const previous = prefsRef.current;
      const optimistic = sanitizePersonalizationPrefs({ ...previous, ...sanitizedPatch });
      clearPendingServerSync();
      setPrefs(optimistic);
      writeLocalPrefs(optimistic, userId);

      // Anonymous / guest sessions persist cleanly in localStorage.
      if (!user) {
        return { ok: true };
      }

      try {
        const res = await apiRequest<{ preferences?: NocturnePersonalizationPrefs }>('/api/users/me/personalization', {
          method: 'PATCH',
          body: JSON.stringify(sanitizedPatch),
        });
        const confirmed = res?.preferences ? sanitizePersonalizationPrefs(res.preferences) : optimistic;
        setPrefs(confirmed);
        writeLocalPrefs(confirmed, userId);
        return { ok: true };
      } catch (err) {
        // Revert to previously confirmed state instead of silently losing saved settings.
        setPrefs(previous);
        writeLocalPrefs(previous, userId);
        const message = err instanceof Error ? err.message : 'Unable to save appearance settings.';
        return { ok: false, error: message };
      }
    },
    [user, ownerUserId, userId, hydrated, clearPendingServerSync],
  );

  const toggleFavorite = useCallback(
    (roomId: string) => {
      if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
      setPrefs((prev) => {
        const base = ownerUserId === userId ? prev : readLocalPrefs(userId);
        const next = sanitizePersonalizationPrefs({
          ...base,
          favoriteRoomIds: toggleFavoriteRoom(base.favoriteRoomIds, roomId),
        });
        writeLocalPrefs(next, userId);
        scheduleServerSync({ favoriteRoomIds: next.favoriteRoomIds });
        return next;
      });
    },
    [scheduleServerSync, ownerUserId, userId, hydrated],
  );

  const isFavorite = useCallback(
    (roomId: string) => activePrefs.favoriteRoomIds.includes(roomId),
    [activePrefs.favoriteRoomIds],
  );

  const dismissRecommendation = useCallback(
    (recId: string) => {
      if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
      setPrefs((prev) => {
        const base = ownerUserId === userId ? prev : readLocalPrefs(userId);
        if (base.dismissedRecommendationIds.includes(recId)) return base;
        const next = sanitizePersonalizationPrefs({
          ...base,
          dismissedRecommendationIds: [recId, ...base.dismissedRecommendationIds].slice(0, 40),
        });
        writeLocalPrefs(next, userId);
        scheduleServerSync({ dismissedRecommendationIds: next.dismissedRecommendationIds });
        return next;
      });
    },
    [scheduleServerSync, ownerUserId, userId, hydrated],
  );

  const clearDismissedRecommendations = useCallback(() => {
    updatePrefs({ dismissedRecommendationIds: [] });
  }, [updatePrefs]);

  const resetPersonalization = useCallback(() => {
    if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
    clearPendingServerSync();
    const clean = sanitizePersonalizationPrefs(DEFAULT_PERSONALIZATION_PREFS);
    setOwnerUserId(userId);
    setPrefs(clean);
    writeLocalPrefs(clean, userId);
    try {
      window.localStorage.removeItem(getWorkspaceRestoreStorageKey(userId));
    } catch {
      // Ignore storage errors
    }
    setWorkspaceSnapshot(null);
    if (user) {
      apiRequest('/api/users/me/personalization', { method: 'DELETE' }).catch(() => {
        // Non-blocking reset
      });
    }
  }, [user, userId, ownerUserId, hydrated, clearPendingServerSync]);

  const recordWorkspaceRoute = useCallback((route: string, roomId: string | null) => {
    if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
    if (!route.startsWith('/') || route.startsWith('//')) return;
    if (route === '/login' || route === '/register' || route === '/forgot-password' || route === '/reset-password') {
      return;
    }
    setWorkspaceSnapshot((prev) => {
      const base = ownerUserId === userId ? prev : null;
      const next: WorkspaceRestoreSnapshot = {
        lastRoute: route.slice(0, 240),
        lastRoomId: roomId,
        projectTabs: base?.projectTabs ?? {},
        dashboardStatusFilter: base?.dashboardStatusFilter ?? null,
        updatedAt: new Date().toISOString(),
      };
      writeWorkspaceSnapshot(next, userId);
      return next;
    });
  }, [ownerUserId, userId, hydrated]);

  const recordProjectTab = useCallback((slug: string, tab: string) => {
    if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
    if (!slug || !/^[a-z0-9_-]{1,64}$/i.test(tab)) return;
    setWorkspaceSnapshot((prev) => {
      const base = ownerUserId === userId ? prev : null;
      const next: WorkspaceRestoreSnapshot = {
        lastRoute: base?.lastRoute ?? `/projects/${encodeURIComponent(slug)}`,
        lastRoomId: base?.lastRoomId ?? null,
        projectTabs: { ...(base?.projectTabs ?? {}), [slug.slice(0, 120)]: tab },
        dashboardStatusFilter: base?.dashboardStatusFilter ?? null,
        updatedAt: new Date().toISOString(),
      };
      writeWorkspaceSnapshot(next, userId);
      return next;
    });
  }, [ownerUserId, userId, hydrated]);

  const recordDashboardFilter = useCallback((filter: string | null) => {
    if (ownerUserId !== userId || (userId !== null && !hydrated)) return;
    setWorkspaceSnapshot((prev) => {
      const base = ownerUserId === userId ? prev : null;
      const next: WorkspaceRestoreSnapshot = {
        lastRoute: base?.lastRoute ?? '/dashboard',
        lastRoomId: base?.lastRoomId ?? null,
        projectTabs: base?.projectTabs ?? {},
        dashboardStatusFilter: filter && /^[a-z_]{1,24}$/.test(filter) ? filter : null,
        updatedAt: new Date().toISOString(),
      };
      writeWorkspaceSnapshot(next, userId);
      return next;
    });
  }, [ownerUserId, userId, hydrated]);

  // Broadcast prefs changes for Three.js canvas loop without React prop-drilling at 60Hz
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('nocturne:personalization-change', { detail: prefsRef.current }));
  }, [activePrefs]);

  const value = useMemo<PersonalizationContextValue>(
    () => ({
      prefs: activePrefs,
      hydrated: ownerUserId === userId && hydrated,
      workspaceSnapshot: activeWorkspaceSnapshot,
      updatePrefs,
      savePrefs,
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
      activePrefs,
      hydrated,
      activeWorkspaceSnapshot,
      ownerUserId,
      userId,
      updatePrefs,
      savePrefs,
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

  const shellValue = useMemo<PersonalizationShellContextValue>(
    () => ({ recordWorkspaceRoute }),
    [recordWorkspaceRoute],
  );
  const topBarValue = useMemo<PersonalizationTopBarContextValue>(
    () => ({ prefs: activePrefs, isFavorite, toggleFavorite }),
    [activePrefs, isFavorite, toggleFavorite],
  );

  const worldCanvasPrefs = useMemo<WorldCanvasPersonalization>(
    () => ({
      avatarColorHex: activePrefs.avatarColorHex,
      avatarAppearance: activePrefs.avatarAppearance,
      vehicleAppearance: activePrefs.vehicleAppearance,
      vehicleSpeedEffects: activePrefs.vehicleSpeedEffects,
      reducedMotionOverride: activePrefs.reducedMotionOverride,
    }),
    [
      activePrefs.avatarColorHex,
      activePrefs.avatarAppearance,
      activePrefs.vehicleAppearance,
      activePrefs.vehicleSpeedEffects,
      activePrefs.reducedMotionOverride,
    ],
  );

  return (
    <PersonalizationContext.Provider value={value}>
      <PersonalizationShellContext.Provider value={shellValue}>
        <PersonalizationTopBarContext.Provider value={topBarValue}>
          <WorldCanvasPersonalizationContext.Provider value={worldCanvasPrefs}>
            {children}
          </WorldCanvasPersonalizationContext.Provider>
        </PersonalizationTopBarContext.Provider>
      </PersonalizationShellContext.Provider>
    </PersonalizationContext.Provider>
  );
}

export function useWorldCanvasPersonalization(): WorldCanvasPersonalization {
  const ctx = useContext(WorldCanvasPersonalizationContext);
  if (!ctx) {
    throw new Error('useWorldCanvasPersonalization must be used within PersonalizationProvider');
  }
  return ctx;
}

export function usePersonalizationTopBar(): PersonalizationTopBarContextValue {
  const ctx = useContext(PersonalizationTopBarContext);
  if (!ctx) {
    throw new Error('usePersonalizationTopBar must be used within PersonalizationProvider');
  }
  return ctx;
}

export function usePersonalizationShell(): PersonalizationShellContextValue {
  const ctx = useContext(PersonalizationShellContext);
  if (!ctx) {
    throw new Error('usePersonalizationShell must be used within PersonalizationProvider');
  }
  return ctx;
}

export function usePersonalization(): PersonalizationContextValue {
  const ctx = useContext(PersonalizationContext);
  if (!ctx) {
    throw new Error('usePersonalization must be used within PersonalizationProvider');
  }
  return ctx;
}
