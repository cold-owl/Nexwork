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
import { useLocation } from 'react-router-dom';

export interface RouteReadinessSnapshot {
  committedPath: string;
  committedSearch: string;
  committedSeq: number;
  isSuspended: boolean;
  isNotFound: boolean;
  missingRoute: string | null;
  error: string | null;
}

interface RouteReadinessContextValue {
  readiness: RouteReadinessSnapshot;
  setSuspended: (suspended: boolean) => void;
  reportRouteCommitted: (pathname: string, search: string) => void;
  reportRouteMissing: (pathname: string, search: string) => void;
  clearRouteMissing: (pathname: string, search: string) => void;
  reportRouteError: (message: string) => void;
  clearRouteError: () => void;
}

const DEFAULT_SNAPSHOT: RouteReadinessSnapshot = {
  committedPath: '',
  committedSearch: '',
  committedSeq: 0,
  isSuspended: false,
  isNotFound: false,
  missingRoute: null,
  error: null,
};

const RouteReadinessContext = createContext<RouteReadinessContextValue | null>(null);

export function RouteReadinessProvider({ children }: { children: ReactNode }) {
  const [readiness, setReadiness] = useState<RouteReadinessSnapshot>(DEFAULT_SNAPSHOT);
  const seqRef = useRef(0);
  const suspendedCountRef = useRef(0);

  const setSuspended = useCallback((suspended: boolean) => {
    suspendedCountRef.current = Math.max(0, suspendedCountRef.current + (suspended ? 1 : -1));
    const nextSuspended = suspendedCountRef.current > 0;
    setReadiness((prev) =>
      prev.isSuspended === nextSuspended ? prev : { ...prev, isSuspended: nextSuspended },
    );
  }, []);

  const reportRouteCommitted = useCallback((pathname: string, search: string) => {
    seqRef.current += 1;
    const nextSeq = seqRef.current;
    const routeKey = `${pathname}${search}`;
    setReadiness((prev) => {
      const stillMissing = prev.missingRoute === routeKey;
      return {
        ...prev,
        committedPath: pathname,
        committedSearch: search,
        committedSeq: nextSeq,
        isNotFound: stillMissing ? prev.isNotFound : false,
        missingRoute: stillMissing ? prev.missingRoute : null,
      };
    });
  }, []);

  const reportRouteMissing = useCallback((pathname: string, search: string) => {
    const routeKey = `${pathname}${search}`;
    setReadiness((prev) =>
      prev.isNotFound && prev.missingRoute === routeKey
        ? prev
        : { ...prev, isNotFound: true, missingRoute: routeKey },
    );
  }, []);

  const clearRouteMissing = useCallback((pathname: string, search: string) => {
    const routeKey = `${pathname}${search}`;
    setReadiness((prev) =>
      prev.missingRoute === routeKey
        ? { ...prev, isNotFound: false, missingRoute: null }
        : prev,
    );
  }, []);

  const reportRouteError = useCallback((message: string) => {
    setReadiness((prev) => (prev.error === message ? prev : { ...prev, error: message }));
  }, []);

  const clearRouteError = useCallback(() => {
    setReadiness((prev) => (prev.error === null ? prev : { ...prev, error: null }));
  }, []);

  const value = useMemo<RouteReadinessContextValue>(
    () => ({
      readiness,
      setSuspended,
      reportRouteCommitted,
      reportRouteMissing,
      clearRouteMissing,
      reportRouteError,
      clearRouteError,
    }),
    [
      readiness,
      setSuspended,
      reportRouteCommitted,
      reportRouteMissing,
      clearRouteMissing,
      reportRouteError,
      clearRouteError,
    ],
  );

  return (
    <RouteReadinessContext.Provider value={value}>{children}</RouteReadinessContext.Provider>
  );
}

export function useRouteReadiness(): RouteReadinessContextValue {
  const ctx = useContext(RouteReadinessContext);
  if (!ctx) {
    throw new Error('useRouteReadiness must be used within RouteReadinessProvider');
  }
  return ctx;
}

/**
 * Mounted INSIDE `<Suspense>` alongside `<Routes>`.
 * Because React holds committing sibling effects inside a suspended boundary until the
 * active lazy route resolves, this beacon fires only after the real route content mounts.
 */
export function RouteCommitBeacon() {
  const { pathname, search } = useLocation();
  const { reportRouteCommitted } = useRouteReadiness();

  useEffect(() => {
    reportRouteCommitted(pathname, search);
  }, [pathname, search, reportRouteCommitted]);

  return null;
}

/**
 * Mounted inside the `<Suspense fallback>` element so the portal controller knows
 * immediately while a lazy destination chunk is still loading.
 */
export function RouteSuspendedBeacon() {
  const { setSuspended } = useRouteReadiness();

  useEffect(() => {
    setSuspended(true);
    return () => {
      setSuspended(false);
    };
  }, [setSuspended]);

  return null;
}

/**
 * Mounted inside `<NotFoundPage />` so portal transitions targeting an unmapped/404
 * route fail cleanly and reveal the 404 chamber instead of falsely marking ready.
 */
export function RouteMissingBeacon() {
  const { pathname, search } = useLocation();
  const { reportRouteMissing, clearRouteMissing } = useRouteReadiness();

  useEffect(() => {
    reportRouteMissing(pathname, search);
    return () => {
      clearRouteMissing(pathname, search);
    };
  }, [pathname, search, reportRouteMissing, clearRouteMissing]);

  return null;
}
