import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api, ApiError, setUnauthorizedHandler } from './api';
import { closeSocket } from './socket';
import type { Me } from './types';

interface AuthCtx {
  me: Me | undefined;
  isLoading: boolean;
  can: (permission: string) => boolean;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me, isLoading } = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Me>('/auth/me'),
    retry: (count, err) => !(err instanceof ApiError && err.status === 401) && count < 2,
    staleTime: 60_000,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      qc.setQueryData(['me'], undefined);
      closeSocket();
      if (!location.pathname.startsWith('/login')) navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
    });
  }, [qc, navigate]);

  const value: AuthCtx = {
    me,
    isLoading,
    can: (p) => !!me?.permissions.includes(p),
    logout: async () => {
      await api.post('/auth/logout').catch(() => undefined);
      closeSocket();
      qc.clear();
      navigate('/login');
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

/** Project-scoped permission check (membership role override → global role). */
export function useProjectCan(projectPermissions: string[] | undefined) {
  const { can } = useAuth();
  return (p: string) => (projectPermissions ? projectPermissions.includes(p) : can(p));
}
