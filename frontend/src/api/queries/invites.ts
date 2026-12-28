import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateHouseholdInviteRequest, HouseholdInviteDto, InvitationCheckResponse, Uuid } from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/**
 * Module « invites » : invitations à créer son propre foyer (administrateur de la plateforme)
 * et vérification publique d'un lien d'invitation (/bienvenue?invitation=CODE).
 */

const INVITES_KEY = ['invites'] as const;

/** Toutes les invitations (admin), plus récentes d'abord. */
export function useInvites(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: INVITES_KEY,
    queryFn: () => api.get<HouseholdInviteDto[]>('/invites'),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

function upsert(list: HouseholdInviteDto[] | undefined, invite: HouseholdInviteDto): HouseholdInviteDto[] | undefined {
  if (!list) return list;
  return list.some((i) => i.id === invite.id) ? list.map((i) => (i.id === invite.id ? invite : i)) : [invite, ...list];
}

export function useCreateInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateHouseholdInviteRequest) => api.post<HouseholdInviteDto>('/invites', body),
    onSuccess: (invite) => {
      qc.setQueryData<HouseholdInviteDto[]>(INVITES_KEY, (list) => upsert(list, invite));
      void qc.invalidateQueries({ queryKey: INVITES_KEY });
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

/** Révoque une invitation non utilisée (le lien cesse aussitôt de fonctionner). */
export function useRevokeInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.del<HouseholdInviteDto>(`/invites/${id}`),
    onSuccess: (invite) => {
      qc.setQueryData<HouseholdInviteDto[]>(INVITES_KEY, (list) => upsert(list, invite));
      void qc.invalidateQueries({ queryKey: INVITES_KEY });
    },
  });
}

/** Vérification publique d'un code reçu (page « Bienvenue »). Désactivée sans code. */
export function useInvitationCheck(code: string | null | undefined) {
  const clean = (code ?? '').trim();
  return useQuery({
    queryKey: ['invitation-check', clean],
    queryFn: () => api.get<InvitationCheckResponse>(`/auth/invitation/${encodeURIComponent(clean)}`),
    enabled: clean.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
}
