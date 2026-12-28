import { useCallback, useMemo } from 'react';
import { useLocalStorage } from '@/lib/hooks';

/**
 * Étapes cochées d'une recette, conservées sur l'appareil (on peut recharger la page en
 * pleine préparation). Les index hors limites (recette modifiée) sont ignorés.
 */
export function useStepProgress(recipeId: string, stepCount: number) {
  const [stored, setStored, clear] = useLocalStorage<number[]>(`kourses:recipe-steps:${recipeId}`, []);
  const done = useMemo(() => new Set((Array.isArray(stored) ? stored : []).filter((i) => Number.isInteger(i) && i >= 0 && i < stepCount)), [stored, stepCount]);

  const toggle = useCallback(
    (index: number) => {
      setStored((prev) => {
        const set = new Set(Array.isArray(prev) ? prev : []);
        if (set.has(index)) set.delete(index);
        else set.add(index);
        return [...set].sort((a, b) => a - b);
      });
    },
    [setStored],
  );

  const setDone = useCallback(
    (index: number, value: boolean) => {
      setStored((prev) => {
        const set = new Set(Array.isArray(prev) ? prev : []);
        if (value) set.add(index);
        else set.delete(index);
        return [...set].sort((a, b) => a - b);
      });
    },
    [setStored],
  );

  const markAll = useCallback(() => setStored(Array.from({ length: stepCount }, (_, i) => i)), [setStored, stepCount]);

  /** Première étape non cochée (reprise du mode cuisine), 0 si tout est fait ou rien commencé. */
  const firstPending = useMemo(() => {
    for (let i = 0; i < stepCount; i++) if (!done.has(i)) return i;
    return 0;
  }, [done, stepCount]);

  return { done, toggle, setDone, markAll, reset: clear, count: done.size, firstPending };
}
