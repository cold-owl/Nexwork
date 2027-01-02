import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { apiRequest, clearInflightApiRequests, getAuthToken, getSessionTransport, setAuthToken } from '../services/api';
import type { PublicUser } from '../types/domain';

interface AuthContextValue {
  user: PublicUser | null;
  authLoading: boolean;
  login: (email: string, password: string) => Promise<PublicUser>;
  register: (payload: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    skills: string[];
  }) => Promise<PublicUser>;
  logout: () => Promise<void>;
  refreshUser: (nextUser: PublicUser) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const AuthUserContext = createContext<PublicUser | null | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(
    () => getSessionTransport() !== 'bearer' || Boolean(getAuthToken()),
  );
  // Every identity-changing action advances the epoch. Older /me/login requests
  // may still resolve at the network layer, but can no longer overwrite the
  // currently selected account.
  const authEpochRef = useRef(0);
  const activeUserRef = useRef<PublicUser | null>(null);
  const commitUser = useCallback((nextUser: PublicUser | null) => {
    activeUserRef.current = nextUser;
    setUser(nextUser);
  }, []);

  useEffect(() => {
    const transport = getSessionTransport();
    if (transport === 'bearer' && !getAuthToken()) {
      setAuthLoading(false);
      return;
    }

    const requestEpoch = ++authEpochRef.current;
    let cancelled = false;
    const isCurrentRequest = () => !cancelled && authEpochRef.current === requestEpoch;
    apiRequest<{ user: PublicUser | null }>('/api/auth/me')
      .then((res) => {
        if (isCurrentRequest()) commitUser(res.user);
      })
      .catch(() => {
        if (isCurrentRequest()) commitUser(null);
      })
      .finally(() => {
        if (isCurrentRequest()) setAuthLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [commitUser]);

  const login = useCallback(async (email: string, password: string) => {
    const requestEpoch = ++authEpochRef.current;
    clearInflightApiRequests();
    try {
      const res = await apiRequest<{ user: PublicUser; token?: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (authEpochRef.current === requestEpoch) {
        clearInflightApiRequests();
        // Same-origin cookie-only responses intentionally omit the token. Clear
        // any previous account's in-memory bearer token so it cannot outrank the
        // newly-issued HttpOnly cookie in dual session mode.
        setAuthToken(res.token ?? null);
        commitUser(res.user);
        setAuthLoading(false);
      }
      return res.user;
    } catch (error) {
      if (authEpochRef.current === requestEpoch) setAuthLoading(false);
      throw error;
    }
  }, [commitUser]);

  const register = useCallback(
    async (payload: {
      displayName: string;
      username: string;
      email: string;
      password: string;
      skills: string[];
    }) => {
      const requestEpoch = ++authEpochRef.current;
      clearInflightApiRequests();
      try {
        const res = await apiRequest<{ user: PublicUser; token?: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (authEpochRef.current === requestEpoch) {
          clearInflightApiRequests();
          setAuthToken(res.token ?? null);
          commitUser(res.user);
          setAuthLoading(false);
        }
        return res.user;
      } catch (error) {
        if (authEpochRef.current === requestEpoch) setAuthLoading(false);
        throw error;
      }
    },
    [commitUser],
  );

  const logout = useCallback(async () => {
    const requestEpoch = ++authEpochRef.current;
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless of network error
    }
    if (authEpochRef.current !== requestEpoch) return;
    clearInflightApiRequests();
    setAuthToken(null);
    commitUser(null);
    setAuthLoading(false);
  }, [commitUser]);

  const refreshUser = useCallback((nextUser: PublicUser) => {
    if (activeUserRef.current?.id !== nextUser.id) {
      authEpochRef.current += 1;
      clearInflightApiRequests();
    }
    commitUser(nextUser);
  }, [commitUser]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, authLoading, login, register, logout, refreshUser }),
    [user, authLoading, login, register, logout, refreshUser],
  );

  return (
    <AuthContext.Provider value={value}>
      <AuthUserContext.Provider value={user}>{children}</AuthUserContext.Provider>
    </AuthContext.Provider>
  );
}

export function useAuthUser(): PublicUser | null {
  const user = useContext(AuthUserContext);
  if (user === undefined) throw new Error('useAuthUser must be used within AuthProvider');
  return user;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
