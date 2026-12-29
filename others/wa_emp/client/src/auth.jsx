import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearToken, getToken, setToken } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setTokenState] = useState(() => getToken());
  const [loading, setLoading] = useState(() => Boolean(getToken()));

  useEffect(() => {
    let cancelled = false;
    const existing = getToken();
    if (!existing) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    api('/auth/me')
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        setTokenState(existing);
      })
      .catch(() => {
        if (cancelled) return;
        clearToken();
        setTokenState('');
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const login = useCallback(async (email, password) => {
    const data = await api('/auth/login', { method: 'POST', body: { email, password } });
    setToken(data.token);
    setTokenState(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setTokenState('');
    setUser(null);
  }, []);

  const updateSession = useCallback(({ token: nextToken, user: nextUser } = {}) => {
    if (nextToken) {
      setToken(nextToken);
      setTokenState(nextToken);
    }
    if (nextUser) setUser(nextUser);
  }, []);

  const value = useMemo(() => ({ user, token, loading, login, logout, updateSession }), [user, token, loading, login, logout, updateSession]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
