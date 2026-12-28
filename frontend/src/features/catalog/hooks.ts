import { useEffect, useRef, type RefObject } from 'react';

/**
 * Appelle `onVisible` quand l'élément sentinelle approche de la zone visible
 * (chargement de la page suivante d'une liste infinie). `version` (ex. nombre de pages chargées)
 * relance l'observation : une sentinelle restée visible après un chargement déclenche la suite.
 */
export function useInfiniteSentinel(ref: RefObject<HTMLElement | null>, onVisible: () => void, enabled: boolean, version = 0, rootMargin = '400px 0px') {
  const cb = useRef(onVisible);
  useEffect(() => {
    cb.current = onVisible;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) cb.current();
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, enabled, version, rootMargin]);
}
