/** Hooks utilitaires génériques (media queries, réseau, anti-rebond, stockage local). */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

/** Écoute une media query CSS : useMediaQuery('(min-width: 1024px)'). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/** Téléphone (< 640 px) : dialogues en bottom sheet, mises en page compactes. */
export function useIsMobile(): boolean {
  return useMediaQuery('(max-width: 639.98px)');
}

/** Ordinateur (≥ 1024 px) : barre latérale de navigation. */
export function useIsDesktop(): boolean {
  return useMediaQuery('(min-width: 1024px)');
}

/** L'utilisateur préfère des animations réduites. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** État du réseau (navigator.onLine), mis à jour en direct. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => (typeof navigator === 'undefined' ? true : navigator.onLine),
    () => true,
  );
}

/** Valeur retardée (recherche au fil de la frappe) : const q = useDebounce(search, 250). */
export function useDebounce<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/**
 * État persistant dans localStorage (JSON). Résiste aux navigateurs qui bloquent le stockage
 * (navigation privée) et se synchronise entre onglets.
 *   const [view, setView] = useLocalStorage<'grid' | 'list'>('kourses:recipes-view', 'grid');
 */
export function useLocalStorage<T>(key: string, initialValue: T): [T, (value: T | ((prev: T) => T)) => void, () => void] {
  const initialRef = useRef(initialValue);
  const [value, setValue] = useState<T>(() => readStorage(key, initialValue));

  useEffect(() => {
    setValue(readStorage(key, initialRef.current));
  }, [key]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) setValue(e.newValue === null ? initialRef.current : readStorage(key, initialRef.current));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        try {
          window.localStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          // Stockage indisponible ou plein : on garde la valeur en mémoire.
        }
        return resolved;
      });
    },
    [key],
  );

  const remove = useCallback(() => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignoré
    }
    setValue(initialRef.current);
  }, [key]);

  return [value, set, remove];
}

/** Appelle `handler` lors d'un clic/toucher en dehors des éléments donnés. */
export function useClickOutside(refs: RefObject<HTMLElement | null>[], handler: () => void, enabled = true): void {
  const latest = useRef({ refs, handler });
  useEffect(() => {
    latest.current = { refs, handler };
  });
  useEffect(() => {
    if (!enabled) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (latest.current.refs.some((r) => r.current?.contains(target))) return;
      latest.current.handler();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [enabled]);
}
