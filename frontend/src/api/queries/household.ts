import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { BudgetAdvice, HouseholdDto, MeResponse, PersonDto, PersonInput, UpdateHouseholdRequest, Uuid } from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/**
 * Module « foyer » : foyer, réglages, invitation, budget conseillé et personnes.
 * Les portions dépendent des personnes et des créneaux : toute mutation invalide aussi
 * les semaines (qk.week / qk.weeks), le budget conseillé et la compatibilité des recettes.
 */

/** Préfixes (invalidation de toutes les semaines, quel que soit leur lundi). */
const WEEK_PREFIX = qk.week('')[0];

function invalidatePlanning(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.budgetAdvice() });
  void qc.invalidateQueries({ queryKey: [WEEK_PREFIX] });
  void qc.invalidateQueries({ queryKey: qk.weeks() });
}

/** Met le foyer à jour dans les caches `household` et `me` (barre latérale, menu « Plus »). */
function storeHousehold(qc: QueryClient, household: HouseholdDto) {
  qc.setQueryData(qk.household(), household);
  qc.setQueryData<MeResponse | null>(qk.me(), (me) => (me ? { ...me, household } : me));
}

// ---------------------------------------------------------------------------
// Foyer
// ---------------------------------------------------------------------------

export function useHousehold(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.household(),
    queryFn: () => api.get<HouseholdDto>('/household'),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

/** PATCH /household (nom, budget, source de prix, créneaux, réglages fusionnés). */
export function useUpdateHousehold() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateHouseholdRequest) => api.patch<HouseholdDto>('/household', patch),
    onSuccess: (household, patch) => {
      storeHousehold(qc, household);
      if (patch.mealSlots || patch.settings || patch.weeklyBudgetCents !== undefined) invalidatePlanning(qc);
      if (patch.priceSource) {
        // Les prix affichés partout dépendent de la source préférée.
        void qc.invalidateQueries({ queryKey: qk.products() });
        void qc.invalidateQueries({ queryKey: qk.recipes() });
        void qc.invalidateQueries({ queryKey: qk.shopping() });
      }
    },
  });
}

/** Nouveau code d'invitation (owner) : l'ancien cesse aussitôt de fonctionner. */
export function useRegenerateInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ inviteCode: string }>('/household/invite/regenerate'),
    onSuccess: ({ inviteCode }) => {
      const current = qc.getQueryData<HouseholdDto>(qk.household());
      if (current) storeHousehold(qc, { ...current, inviteCode });
      else void qc.invalidateQueries({ queryKey: qk.household() });
      void qc.invalidateQueries({ queryKey: qk.me() });
    },
  });
}

/** Budget conseillé (repère indicatif, 3 niveaux, détail par personne). */
export function useBudgetAdvice(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.budgetAdvice(),
    queryFn: () => api.get<BudgetAdvice>('/household/budget-advice'),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

// ---------------------------------------------------------------------------
// Personnes
// ---------------------------------------------------------------------------

/** Toutes les personnes (actives et inactives), triées par sortOrder. */
export function usePersons(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.persons(),
    queryFn: () => api.get<PersonDto[]>('/persons'),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

function sortPersons(list: PersonDto[]): PersonDto[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
}

function afterPersonsChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.persons() });
  // Allergies et régimes changent la compatibilité des recettes.
  void qc.invalidateQueries({ queryKey: qk.recipes() });
  invalidatePlanning(qc);
}

export function useCreatePerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PersonInput) => api.post<PersonDto>('/persons', input),
    onSuccess: (person) => {
      qc.setQueryData<PersonDto[]>(qk.persons(), (list) => (list ? sortPersons([...list.filter((p) => p.id !== person.id), person]) : list));
      afterPersonsChange(qc);
    },
  });
}

export interface UpdatePersonVariables {
  id: Uuid;
  patch: Partial<PersonInput>;
}

export function useUpdatePerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: UpdatePersonVariables) => api.patch<PersonDto>(`/persons/${id}`, patch),
    onSuccess: (person) => {
      qc.setQueryData<PersonDto[]>(qk.persons(), (list) => (list ? sortPersons(list.map((p) => (p.id === person.id ? person : p))) : list));
      afterPersonsChange(qc);
    },
  });
}

export function useDeletePerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.del(`/persons/${id}`),
    onSuccess: (_void, id) => {
      qc.setQueryData<PersonDto[]>(qk.persons(), (list) => (list ? list.filter((p) => p.id !== id) : list));
      afterPersonsChange(qc);
      void qc.invalidateQueries({ queryKey: qk.absences() });
      void qc.invalidateQueries({ queryKey: qk.memoryFacts() });
    },
  });
}

/** Santé du serveur (version affichée dans « À propos »). */
export function useServerHealth() {
  return useQuery({ queryKey: ['health'] as const, queryFn: () => api.get<{ ok: boolean; version: string }>('/health'), staleTime: 5 * 60_000 });
}
