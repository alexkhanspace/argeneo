import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthStatus, LoginRequest, MeResponse, RegisterRequest } from '@shared/api-types';
import { api, ApiError } from '@/api/client';
import { qk } from '@/api/queryKeys';

export function useAuthStatus() {
  return useQuery({ queryKey: qk.authStatus(), queryFn: () => api.get<AuthStatus>('/auth/status'), staleTime: 60_000 });
}

/** Session courante. `data` = null si non connecté (401). */
export function useMe() {
  return useQuery({
    queryKey: qk.me(),
    queryFn: async () => {
      try {
        return await api.get<MeResponse>('/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginRequest) => api.post<MeResponse>('/auth/login', body),
    onSuccess: (me) => {
      qc.setQueryData(qk.me(), me);
      qc.invalidateQueries({ queryKey: qk.authStatus() });
    },
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RegisterRequest) => api.post<MeResponse>('/auth/register', body),
    onSuccess: (me) => {
      qc.setQueryData(qk.me(), me);
      qc.invalidateQueries({ queryKey: qk.authStatus() });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(qk.me(), null);
    },
  });
}
