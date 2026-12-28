import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RecipeCourse, RecipeListQuery, RecipeOrigin } from '@shared/api-types';
import { useDebounce } from '@/lib/hooks';
import { COURSE_OPTIONS, FAST_MINUTES, SORT_OPTIONS, type RecipeSort } from './constants';

const COURSES = new Set<string>(COURSE_OPTIONS.map((c) => c.code));
const ORIGINS = new Set<string>(['family', 'gemini', 'import']);
const SORTS = new Set<string>(SORT_OPTIONS.map((s) => s.value));

export interface RecipeFilters {
  q: string;
  fast: boolean;
  favorite: boolean;
  origin: RecipeOrigin | null;
  course: RecipeCourse | null;
  sort: RecipeSort | null;
  /** « En promo cette semaine » : recettes qui profitent des promotions (filtre local, GET /api/deals). */
  promo: boolean;
}

/**
 * Filtres de la page Recettes, gardés dans l'URL (?q=…&rapide=1&favoris=1&origine=family&type=dessert&tri=cost&promo=1)
 * pour qu'un retour arrière ou un lien partagé retrouve la même vue.
 */
export function useRecipeFilters() {
  const [params, setParams] = useSearchParams();
  const filters: RecipeFilters = useMemo(() => {
    const origin = params.get('origine');
    const course = params.get('type');
    const sort = params.get('tri');
    return {
      q: params.get('q') ?? '',
      fast: params.get('rapide') === '1',
      favorite: params.get('favoris') === '1',
      origin: origin && ORIGINS.has(origin) ? (origin as RecipeOrigin) : null,
      course: course && COURSES.has(course) ? (course as RecipeCourse) : null,
      sort: sort && SORTS.has(sort) ? (sort as RecipeSort) : null,
      promo: params.get('promo') === '1',
    };
  }, [params]);

  const update = useCallback(
    (patch: Partial<RecipeFilters>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const set = (k: string, v: string | null) => (v ? next.set(k, v) : next.delete(k));
          if ('q' in patch) set('q', patch.q?.trim() ? patch.q : null);
          if ('fast' in patch) set('rapide', patch.fast ? '1' : null);
          if ('favorite' in patch) set('favoris', patch.favorite ? '1' : null);
          if ('origin' in patch) set('origine', patch.origin ?? null);
          if ('course' in patch) set('type', patch.course ?? null);
          if ('sort' in patch) set('tri', patch.sort ?? null);
          if ('promo' in patch) set('promo', patch.promo ? '1' : null);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // Saisie de recherche fluide : état local, URL mise à jour après une courte pause.
  const [search, setSearch] = useState(filters.q);
  const debounced = useDebounce(search, 250);
  useEffect(() => {
    if (debounced.trim() !== filters.q.trim()) update({ q: debounced });
    // Seule la saisie déclenche la synchronisation vers l'URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  // Navigation (retour arrière, lien) : l'URL fait foi.
  const [lastUrlQ, setLastUrlQ] = useState(filters.q);
  if (filters.q !== lastUrlQ) {
    setLastUrlQ(filters.q);
    if (filters.q.trim() !== debounced.trim()) setSearch(filters.q);
  }

  const query: RecipeListQuery = useMemo(
    () => ({
      q: filters.q || undefined,
      maxMinutes: filters.fast ? FAST_MINUTES : undefined,
      favorite: filters.favorite || undefined,
      origin: filters.origin ?? undefined,
      course: filters.course ?? undefined,
      sort: filters.sort ?? undefined,
    }),
    [filters],
  );

  const activeCount =
    (filters.q ? 1 : 0) + (filters.fast ? 1 : 0) + (filters.favorite ? 1 : 0) + (filters.origin ? 1 : 0) + (filters.course ? 1 : 0) + (filters.promo ? 1 : 0);

  const reset = useCallback(() => {
    setSearch('');
    update({ q: '', fast: false, favorite: false, origin: null, course: null, promo: false });
  }, [update]);

  return { filters, update, query, search, setSearch, activeCount, reset };
}
