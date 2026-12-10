import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getScope, getToken, setScope as saveScope, setToken, setUnauthorizedHandler } from '../lib/api';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }) {
  const qc = useQueryClient();
  const [token, setTok] = useState(getToken());
  const [scope, setScopeState] = useState(getScope());
  const [toasts, setToasts] = useState([]);

  const logout = useCallback(() => { setToken(null); setTok(null); qc.clear(); }, [qc]);
  useEffect(() => setUnauthorizedHandler(logout), [logout]);

  const me = useQuery({ queryKey: ['me', token], queryFn: () => api.get('/auth/me'), enabled: !!token, staleTime: 60_000 });

  // If the saved scope is no longer an account this user can see, fall back to consolidated.
  useEffect(() => {
    if (!me.data) return;
    if (scope !== 'all' && !me.data.accounts.some((a) => String(a.id) === String(scope))) { saveScope('all'); setScopeState('all'); }
  }, [me.data, scope]);

  const setScope = useCallback((s) => {
    saveScope(s); setScopeState(String(s));
    // Every scoped query refetches for the new account. Account list and profile stay.
    qc.removeQueries({ predicate: (q) => !['me', 'gst-accounts-list'].includes(q.queryKey[0]) });
  }, [qc]);

  const login = useCallback((t) => { setToken(t); setTok(t); }, []);
  const toast = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  const value = useMemo(() => {
    const accounts = me.data?.accounts || [];
    const current = scope === 'all' ? null : accounts.find((a) => String(a.id) === String(scope)) || null;
    const modules = me.data?.modules || {};
    return {
      token, login, logout, me: me.data, meLoading: me.isLoading, meError: me.error,
      accounts, activeAccounts: accounts.filter((a) => a.status === 'active'),
      scope, setScope, current,
      can: (module, level = 'view') => !!modules[module] && (level === 'view' || modules[module] === 'edit'),
      canDelete: ['owner', 'admin', 'accountant'].includes(me.data?.user?.role),
      toast, toasts,
    };
  }, [token, login, logout, me.data, me.isLoading, me.error, scope, setScope, toast, toasts]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
