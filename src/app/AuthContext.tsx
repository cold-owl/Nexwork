import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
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

  useEffect(() => {
    const transport = getSessionTransport();
    if (transport === 'bearer' && !getAuthToken()) {
      setAuthLoading(false);
      return;
    }

    let cancelled = false;
    apiRequest<{ user: PublicUser | null }>('/api/auth/me')
      .then((res) => {
        if (!cancelled) {
          setUser(res.user);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAuthLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ user: PublicUser; token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    clearInflightApiRequests();
    if (res.token) {
      setAuthToken(res.token);
    }
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (payload: {
      displayName: string;
      username: string;
      email: string;
      password: string;
      skills: string[];
    }) => {
      const res = await apiRequest<{ user: PublicUser; token?: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      clearInflightApiRequests();
      if (res.token) {
        setAuthToken(res.token);
      }
      setUser(res.user);
      return res.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless of network error
    }
    clearInflightApiRequests();
    setAuthToken(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback((nextUser: PublicUser) => {
    setUser((prev) => {
      if (prev?.id !== nextUser.id) {
        clearInflightApiRequests();
      }
      return nextUser;
    });
  }, []);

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
