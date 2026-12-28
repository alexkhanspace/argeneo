import { useQuery } from '@tanstack/react-query';
import type { ReferenceData } from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/** Référentiels (allergènes, régimes, rayons, unités…) — quasi statiques. */
export function useReference() {
  return useQuery({ queryKey: qk.reference(), queryFn: () => api.get<ReferenceData>('/reference'), staleTime: Infinity });
}

/** Accès rapide par code. */
export function useRefMaps() {
  const { data } = useReference();
  return {
    data,
    rayon: (code: string) => data?.rayons.find((r) => r.code === code),
    allergen: (code: string) => data?.allergens.find((a) => a.code === code),
    diet: (code: string) => data?.diets.find((d) => d.code === code),
    unit: (code: string) => data?.units.find((u) => u.code === code),
  };
}
