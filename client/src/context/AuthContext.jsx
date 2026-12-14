import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { http, onUnauthorized, setCsrfToken } from '../api/http.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // The server session is the source of truth; the client only mirrors it.
  const refresh = useCallback(async () => {
    try {
      const data = await http.get('/api/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The session ended on the server: forget the user, so protected pages send them to log in.
  useEffect(() => {
    onUnauthorized(() => setUser(null));
    return () => onUnauthorized(null);
  }, []);

  const login = useCallback(async (email, password) => {
    // The response carries a new CSRF token for the regenerated session (http.js stores it).
    const data = await http.post('/api/auth/login', { email, password });
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await http.post('/api/auth/logout');
    } finally {
      // The old token died with the session.
      setCsrfToken(null);
      setUser(null);
    }
  }, []);

  const register = useCallback((data) => http.post('/api/auth/register', data), []);

  const value = useMemo(() => ({ user, loading, login, logout, register, refresh }), [user, loading, login, logout, register, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
